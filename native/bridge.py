"""Local native messaging host for OpenAI ChatGPT, Anthropic Claude, and Sber GigaChat.

One request per port; never persists conversations on disk.
All provider credentials are encrypted in Windows DPAPI inside %LOCALAPPDATA%\\SearchGPTPanel\\account.bin.
"""
import base64
import ctypes
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import struct
import sys
import tempfile
import threading
import time
import uuid
import xml.etree.ElementTree as ET
import zipfile
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

import requests

try:
    import msvcrt
except ImportError:  # pragma: no cover - non-Windows test fallback
    msvcrt = None

try:
    import jwt
except ImportError:  # pragma: no cover - allows offline unit tests without PyJWT
    jwt = None

try:
    import win32crypt
    import win32event
except ImportError:  # pragma: no cover - allows offline unit tests without pywin32
    win32crypt = None
    win32event = None

AUTH = 'https://auth.openai.com'
API = 'https://api.openai.com/v1'
TOKEN = AUTH + '/api/accounts/oauth/token'
SCOPE = 'chatgpt.tokens.use.direct'
DYNAMIC = 'dynamic_agent_client'

ANTHROPIC_API = 'https://api.anthropic.com/v1'
ANTHROPIC_VERSION = '2023-06-01'

GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta'
GROQ_API = 'https://api.groq.com/openai/v1'

GIGACHAT_OAUTH = 'https://ngw.devices.sberbank.ru:9443/api/v2/oauth'
GIGACHAT_API = 'https://gigachat.devices.sberbank.ru/api/v1'
GIGACHAT_SCOPES = ('GIGACHAT_API_PERS', 'GIGACHAT_API_B2B', 'GIGACHAT_API_CORP')

PROVIDERS = ('openai', 'anthropic', 'gemini', 'gigachat')
PROVIDER_LABELS = {
    'openai': 'ChatGPT',
    'anthropic': 'Claude',
    'gemini': 'Gemini',
    'gigachat': 'GigaChat',
}

DIRECTORY = Path(os.environ.get('LOCALAPPDATA', str(Path.home()))) / 'SearchGPTPanel'
ACCOUNT = DIRECTORY / 'account.bin'
NET = requests.Session()
NET.trust_env = False  # Never read credentials from netrc.
NET.headers['User-Agent'] = 'GlintPanel/1.0'
EFFORTS = ('none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max')
MAX_PAYLOAD = 2_000_000
MAX_SYSTEM_CHARS = 12_000


class Problem(Exception):
    pass


def emit(kind, **fields):
    data = json.dumps(dict(type=kind, **fields), ensure_ascii=False).encode('utf-8')
    if len(data) > 1_000_000:
        raise Problem('size')
    sys.stdout.buffer.write(struct.pack('<I', len(data)) + data)
    sys.stdout.buffer.flush()


@contextmanager
def locked():
    # Serialize registration, connects, and refreshes across simultaneous search tabs.
    handle = win32event.CreateMutex(None, False, r'Local\SearchGPTPanel.OAuth.v2')
    rc = win32event.WaitForSingleObject(handle, 8000)
    if rc not in (0, 128):
        raise Problem('busy')
    try:
        yield
    finally:
        win32event.ReleaseMutex(handle)
        handle.Close()


def empty_vault():
    return {'version': 2, 'providers': {p: {} for p in PROVIDERS}, 'voice': {}}


def normalize_vault(raw):
    """Migrate legacy v2.0 flat OpenAI account dict to multi-provider vault format."""
    if not isinstance(raw, dict) or not raw:
        return empty_vault()
    if isinstance(raw.get('providers'), dict):
        providers = {}
        for p in PROVIDERS:
            entry = raw['providers'].get(p)
            providers[p] = dict(entry) if isinstance(entry, dict) else {}
        voice = dict(raw['voice']) if isinstance(raw.get('voice'), dict) else {}
        return {'version': 2, 'providers': providers, 'voice': voice}
    # Legacy flat OpenAI dict
    legacy_keys = ('host', 'client_id', 'sub', 'email', 'connection', 'access_token',
                   'refresh_token', 'scope', 'expires', 'id_token', 'models')
    openai = {k: raw[k] for k in legacy_keys if k in raw}
    return {'version': 2, 'providers': {'openai': openai, 'anthropic': {}, 'gemini': {}, 'gigachat': {}}, 'voice': {}}


def load_vault():
    if not ACCOUNT.exists():
        return empty_vault()
    try:
        raw = win32crypt.CryptUnprotectData(ACCOUNT.read_bytes(), None, None, None, 1)[1]
        return normalize_vault(json.loads(raw))
    except Exception:
        raise Problem('storage') from None


def save_vault(vault):
    try:
        DIRECTORY.mkdir(exist_ok=True, parents=True)
        sealed = win32crypt.CryptProtectData(
            json.dumps(normalize_vault(vault)).encode('utf-8'),
            'Search AI Panel',
            None,
            None,
            None,
            1,
        )
        with tempfile.NamedTemporaryFile(dir=DIRECTORY, delete=False) as f:
            f.write(sealed)
            f.flush()
            os.fsync(f.fileno())
        os.replace(f.name, ACCOUNT)
    except Exception:
        raise Problem('storage') from None


def mask_secret(secret):
    s = (secret or '').strip()
    if not s:
        return ''
    if len(s) <= 8:
        return '••••' + s[-2:] if len(s) >= 2 else '••••'
    prefix = s[:7] if s.startswith('sk-ant-') else s[:4] if s.startswith(('sk-', 'gsk_')) else ''
    return f'{prefix}••••{s[-4:]}'


def normalize_gigachat_key(raw_key):
    """Accept either Base64 Authorization Key or raw 'client_id:client_secret'."""
    key = (raw_key or '').strip()
    if key.lower().startswith('basic '):
        key = key[6:].strip()
    if not key:
        raise Problem('auth_key')
    if ':' in key:
        return base64.b64encode(key.encode('utf-8')).decode('ascii')
    # Reject obvious whitespace garbage
    if re.search(r'\s', key):
        raise Problem('auth_key')
    return key


def parse_gigachat_expiry(data):
    """Sber OAuth returns expires_at in ms (>1e12) or seconds, or expires_in."""
    now = time.time()
    exp_at = data.get('expires_at')
    if isinstance(exp_at, (int, float)) and exp_at > 0:
        return float(exp_at) / 1000.0 if exp_at > 1e12 else float(exp_at)
    exp_in = data.get('expires_in')
    if isinstance(exp_in, (int, float)) and exp_in > 0:
        return now + float(exp_in)
    return now + 1800.0


def error_code(err, status=0):
    if not isinstance(err, dict):
        err = {'code': err}
    code = str(err.get('code') or err.get('type') or '').lower()
    message = str(err.get('message') or '').lower()
    if code in ('subscription_sharing_usage_limit_exceeded', 'insufficient_quota'):
        return 'limit'
    if code == 'subscription_sharing_usage_unavailable':
        return 'unavailable'
    if status == 401 or code in ('invalid_grant', 'invalid_token', 'token_expired', 'authentication_error'):
        return 'login'
    if status == 429 or code in ('rate_limit_exceeded', 'rate_limit_error'):
        return 'rate'
    if code in ('overloaded_error', 'api_error') or status in (502, 503, 504, 529):
        return 'server'
    if code in ('model_not_found', 'model_not_available', 'not_found_error') or err.get('param') == 'model':
        if 'model' in message or 'model' in code or err.get('param') == 'model':
            return 'model'
    if 'reasoning' in str(err.get('param', '')).lower() or 'effort' in message or 'output_config' in message:
        return 'effort'
    if code in ('context_length_exceeded', 'input_too_large') or 'context length' in message or 'too many tokens' in message:
        return 'size'
    if status == 403 or code == 'permission_error':
        return 'denied'
    if status >= 500:
        return 'server'
    return 'request'


def check(r):
    if r.status_code == 200:
        return
    try:
        payload = r.json()
        err = payload.get('error', payload) if isinstance(payload, dict) else {}
    except (ValueError, AttributeError):
        err = {}
    raise Problem(error_code(err, r.status_code))


def access(data):
    return {'Authorization': 'Bearer ' + data['access_token']}


def anthropic_headers(entry, stream=False):
    h = {
        'x-api-key': entry['api_key'],
        'anthropic-version': ANTHROPIC_VERSION,
        'Content-Type': 'application/json',
    }
    if stream:
        h['Accept'] = 'text/event-stream'
    return h


def exchange(**fields):
    with NET.post(TOKEN, data=dict(resource=API, **fields), allow_redirects=False, timeout=(12, 35)) as res:
        check(res)
        return res.json()


def log_diag(stage, exc_name):
    """Best-effort non-secret diagnostic note (never logs tokens, keys, or headers)."""
    try:
        DIRECTORY.mkdir(exist_ok=True, parents=True)
        line = f'{time.strftime("%Y-%m-%dT%H:%M:%S%z")} {stage}: {exc_name}\n'
        with (DIRECTORY / 'last_error.log').open('a', encoding='utf-8') as f:
            f.write(line)
    except Exception:
        pass


def verify_id(raw, client, nonce, previous):
    try:
        head = jwt.get_unverified_header(raw)
        if head.get('alg') != 'RS256' or not head.get('kid'):
            log_diag('verify_id', 'BadHeader')
            raise Problem('identity')
        with NET.get(AUTH + '/.well-known/jwks.json', allow_redirects=False, timeout=(12, 20)) as r:
            check(r)
            key = next(k for k in r.json()['keys'] if k['kid'] == head['kid'] and k['kty'] == 'RSA')
        claims = jwt.decode(
            raw,
            jwt.PyJWK.from_dict(key).key,
            algorithms=['RS256'],
            audience=client,
            leeway=120,
            options={'require': ['exp', 'sub', 'aud', 'iss'], 'verify_iss': False},
        )
        if str(claims.get('iss') or '').rstrip('/') != AUTH:
            log_diag('verify_id', 'BadIssuer')
            raise Problem('identity')
        if 'nonce' in claims and not hmac.compare_digest(str(claims['nonce']), str(nonce)):
            log_diag('verify_id', 'BadNonce')
            raise Problem('identity')
        if not claims.get('sub'):
            log_diag('verify_id', 'MissingSub')
            raise Problem('identity')
        if previous and previous != claims['sub']:
            log_diag('verify_id', 'SubMismatch')
            raise Problem('identity')
        return claims
    except Problem:
        raise
    except Exception as ex:
        log_diag('verify_id', type(ex).__name__)
        raise Problem('identity') from None


def update_openai_tokens(vault, tokens):
    state = vault['providers']['openai']
    scope = tokens.get('scope', state.get('scope', ''))
    if SCOPE not in scope.split():
        raise Problem('plan')
    if not tokens.get('access_token') or not tokens.get('refresh_token') or tokens.get('token_type', 'bearer').lower() != 'bearer':
        raise Problem('login')
    state.update(
        access_token=tokens['access_token'],
        refresh_token=tokens['refresh_token'],
        scope=scope,
        expires=time.time() + int(tokens['expires_in']),
    )
    if tokens.get('id_token'):
        state['id_token'] = tokens['id_token']
    save_vault(vault)


def callback(query, state, client):
    params = parse_qs(query, keep_blank_values=True, max_num_fields=20)
    if len(params.get('state', [])) != 1 or not hmac.compare_digest(params['state'][0].encode(), state.encode()):
        return None
    if 'error' in params:
        return 'cancelled'
    issued = params.get('client_id', [client])
    code = params.get('code', [])
    if len(issued) != 1 or not issued[0] or issued[0] == DYNAMIC or (client and issued[0] != client):
        return 'identity'
    if len(code) != 1 or not code[0]:
        return 'identity'
    return issued[0], code[0]


class LocalServer(HTTPServer):
    allow_reuse_address = False

    def handle_error(self, *args):
        pass


def authorize_openai(vault):
    account = vault['providers']['openai']
    state, nonce, verifier = (secrets.token_urlsafe(48) for _ in range(3))
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
    client = account.get('client_id')

    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            self.request.settimeout(4)
            super().setup()

        def log_message(self, *args):
            pass

        def do_GET(self):
            uri = urlsplit(self.path)
            if self.headers.get('Host') != host or uri.path != '/auth/callback' or uri.netloc:
                return self.send_error(404)
            result = callback(uri.query, state, client)
            if not result:
                return self.send_error(400)
            self.server.result = result
            ok = isinstance(result, tuple)
            title = 'Вход выполнен' if ok else 'Вход не завершён'
            subtitle = (
                'Закрой эту вкладку и вернись в боковую панель GLINT.'
                if ok
                else 'Попробуй ещё раз из боковой панели GLINT.'
            )
            icon_bg = '#4F378B' if ok else 'rgba(242,184,181,.16)'
            icon_color = '#EADDFF' if ok else '#F2B8B5'
            icon_svg = (
                '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5L20 7"/></svg>'
                if ok
                else '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>'
            )
            body = (
                '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
                '<title>GLINT</title>'
                '<style>'
                '*{box-sizing:border-box}'
                'body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;'
                'color:#E6E0E9;background:#141218;font-family:"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif}'
                '.card{width:100%;max-width:410px;padding:36px 30px;text-align:center;border-radius:32px;background:#211F26}'
                '.badge{display:grid;place-items:center;width:64px;height:64px;margin:0 auto 20px;border-radius:22px;'
                'background:' + icon_bg + ';color:' + icon_color + '}'
                'h1{margin:0 0 8px;font-size:24px;font-weight:700;letter-spacing:-.02em;color:#F2B8E8}'
                'p{margin:0;color:#CAC4D0;font-size:14.5px;line-height:1.5}'
                '.brand{margin-top:24px;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#938F99;font-weight:600}'
                '</style>'
                '<div class="card">'
                '<div class="badge">' + icon_svg + '</div>'
                '<h1>' + title + '</h1>'
                '<p>' + subtitle + '</p>'
                '<div class="brand">GLINT</div>'
                '</div></html>'
            ).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'")
            self.send_header('Referrer-Policy', 'no-referrer')
            self.end_headers()
            self.wfile.write(body)

    with LocalServer(('127.0.0.1', 0), Handler) as server:
        server.timeout = 1
        server.result = None
        host = '127.0.0.1:' + str(server.server_port)
        redirect = 'http://' + host + '/auth/callback'
        args = dict(
            client_id=client or DYNAMIC,
            ext_agent_host_id=account['host'],
            response_type='code',
            redirect_uri=redirect,
            resource=API,
            state=state,
            nonce=nonce,
            code_challenge=challenge,
            code_challenge_method='S256',
            scope='openid profile email offline_access resource.invoke ' + SCOPE,
        )
        if not client:
            args['agent_name_hint'] = 'GLINT'
        os.startfile(AUTH + '/api/accounts/authorize?' + urlencode(args))
        deadline = time.monotonic() + 300
        while not server.result and time.monotonic() < deadline:
            server.handle_request()
        if not isinstance(server.result, tuple):
            raise Problem(server.result or 'expired')
        issued, code = server.result
    tokens = exchange(
        grant_type='authorization_code',
        client_id=issued,
        code=code,
        code_verifier=verifier,
        redirect_uri=redirect,
    )
    claims = verify_id(tokens.get('id_token', ''), issued, nonce, account.get('sub') if client else None)
    account.update(
        client_id=issued,
        sub=claims['sub'],
        email=claims.get('email', ''),
        connection=secrets.token_hex(16),
    )
    update_openai_tokens(vault, tokens)


def ensure_openai_token(vault):
    account = vault['providers']['openai']
    if not account.get('access_token'):
        return None
    if account.get('expires', 0) <= time.time() + 60:
        replacement = exchange(
            grant_type='refresh_token',
            client_id=account['client_id'],
            refresh_token=account['refresh_token'],
        )
        update_openai_tokens(vault, replacement)
    return account


def fetch_gigachat_token(auth_key, scope, insecure_tls=False):
    if scope not in GIGACHAT_SCOPES:
        scope = GIGACHAT_SCOPES[0]
    try:
        with NET.post(
            GIGACHAT_OAUTH,
            headers={
                'Authorization': 'Basic ' + auth_key,
                'RqUID': str(uuid.uuid4()),
                'Content-Type': 'application/x-www-form-urlencoded',
                'Accept': 'application/json',
            },
            data={'scope': scope},
            verify=not insecure_tls,
            allow_redirects=False,
            timeout=(12, 25),
        ) as r:
            if r.status_code == 401:
                raise Problem('auth_key')
            check(r)
            data = r.json()
    except requests.exceptions.SSLError:
        raise Problem('tls') from None
    token = data.get('access_token')
    if not token:
        raise Problem('auth_key')
    return token, parse_gigachat_expiry(data)


def ensure_gigachat_token(vault):
    entry = vault['providers']['gigachat']
    if not entry.get('auth_key'):
        return None
    if not entry.get('access_token') or entry.get('expires', 0) <= time.time() + 120:
        token, exp = fetch_gigachat_token(
            entry['auth_key'],
            entry.get('scope', GIGACHAT_SCOPES[0]),
            bool(entry.get('insecure_tls', False)),
        )
        entry['access_token'] = token
        entry['expires'] = exp
        save_vault(vault)
    return entry


def openai_levels(row):
    keys = (
        'supported_reasoning_levels',
        'supported_reasoning_efforts',
        'supportedReasoningEfforts',
        'supportedReasoningLevels',
        'reasoning_efforts',
        'reasoning_levels',
    )
    for key in keys:
        choices = row.get(key)
        if isinstance(choices, list):
            values = [
                i.get('effort') or i.get('reasoningEffort') or i.get('value') or i.get('level')
                if isinstance(i, dict) else i
                for i in choices
            ]
            return [e for e in EFFORTS if e in values]
    slug = str(row.get('slug', '')).lower()
    if row.get('supports_reasoning') is False or 'instant' in slug or '-chat' in slug:
        return []
    if re.match(r'^gpt-6(?:\.1-terra|-luna)(?:-|$)', slug):
        return ['none', 'low', 'medium', 'high', 'xhigh', 'max']
    if re.match(r'^gpt-6(?:(?:\.3)?-astra|\.1-sol)(?:-|$)', slug):
        return ['low', 'medium', 'high', 'xhigh', 'max']
    if re.match(r'^gpt-(?:6|5\.[45])', slug) and '-pro' not in slug:
        return ['low', 'medium', 'high', 'xhigh']
    if re.match(r'^(gpt-5|o[34])', slug) and '-pro' not in slug:
        return ['low', 'medium', 'high']
    return []


def anthropic_levels(model_id):
    slug = (model_id or '').lower()
    if re.search(r'(opus-4-[789]|opus-5|sonnet-5|haiku-5|fable-5)', slug):
        return ['low', 'medium', 'high', 'xhigh', 'max']
    if re.search(r'(opus-4-[56]|sonnet-4-[56])', slug):
        return ['low', 'medium', 'high']
    return []


def gemini_levels(model_id):
    slug = (model_id or '').lower()
    if any(k in slug for k in ('gemini-4', 'gemini-3', 'gemini-2.5', 'thinking')):
        if 'lite' in slug and '2.5' not in slug and '3' not in slug and '4' not in slug:
            return []
        return ['low', 'medium', 'high']
    return []


def gigachat_levels(model_id):
    slug = (model_id or '').lower()
    if any(k in slug for k in ('reasoning', 'thinking', 'ultra', 'max', 'gigachat-3')):
        return ['low', 'medium', 'high']
    return []


def catalog_openai(vault):
    account = ensure_openai_token(vault)
    if not account:
        raise Problem('login')
    with NET.get(API + '/models', headers=access(account), timeout=(12, 25), allow_redirects=False) as r:
        check(r)
        rows = r.json().get('models', [])
    models = []
    for row in rows:
        if row.get('visibility') != 'list' or not row.get('slug'):
            continue
        models.append(dict(id=row['slug'], label=row.get('display_name') or row['slug'], levels=openai_levels(row)))
    if not models:
        raise Problem('empty')
    account['models'] = models
    save_vault(vault)
    return models


def catalog_anthropic(vault):
    entry = vault['providers']['anthropic']
    if not entry.get('api_key'):
        raise Problem('auth_key')
    with NET.get(ANTHROPIC_API + '/models?limit=100', headers=anthropic_headers(entry), timeout=(12, 25), allow_redirects=False) as r:
        if r.status_code == 401:
            raise Problem('auth_key')
        check(r)
        rows = r.json().get('data', [])
    models = []
    for row in rows:
        mid = row.get('id')
        if not mid:
            continue
        models.append(dict(id=mid, label=row.get('display_name') or mid, levels=anthropic_levels(mid)))
    if not models:
        raise Problem('empty')
    entry['models'] = models
    save_vault(vault)
    return models


def catalog_gemini(vault):
    entry = vault['providers']['gemini']
    if not entry.get('api_key'):
        raise Problem('auth_key')
    with NET.get(
        GEMINI_API + '/models?pageSize=100',
        headers={'x-goog-api-key': entry['api_key']},
        allow_redirects=False,
        timeout=(12, 25),
    ) as r:
        if r.status_code in (400, 401, 403):
            try:
                msg = str(r.json().get('error', {}).get('message', '')).lower()
            except ValueError:
                msg = ''
            if r.status_code == 401 or 'api key' in msg or 'key not valid' in msg:
                raise Problem('auth_key')
        check(r)
        rows = r.json().get('models', [])
    models = []
    for row in rows:
        methods = row.get('supportedGenerationMethods') or []
        if 'generateContent' not in methods:
            continue
        raw_name = str(row.get('name') or '')
        mid = raw_name[7:] if raw_name.startswith('models/') else raw_name
        if not mid or 'embed' in mid.lower() or 'imagen' in mid.lower() or 'veo' in mid.lower() or 'tts' in mid.lower():
            continue
        label = row.get('displayName') or mid
        models.append(dict(id=mid, label=label, levels=gemini_levels(mid)))
    if not models:
        raise Problem('empty')
    entry['models'] = models
    save_vault(vault)
    return models


def catalog_gigachat(vault):
    entry = ensure_gigachat_token(vault)
    if not entry:
        raise Problem('auth_key')
    try:
        with NET.get(
            GIGACHAT_API + '/models',
            headers=access(entry),
            verify=not bool(entry.get('insecure_tls', False)),
            allow_redirects=False,
            timeout=(12, 25),
        ) as r:
            if r.status_code == 401:
                raise Problem('auth_key')
            check(r)
            rows = r.json().get('data', [])
    except requests.exceptions.SSLError:
        raise Problem('tls') from None
    models = []
    for row in rows:
        mid = row.get('id')
        if not mid:
            continue
        if row.get('type') == 'embedder' or 'embed' in mid.lower():
            continue
        models.append(dict(id=mid, label=mid, levels=gigachat_levels(mid)))
    if not models:
        raise Problem('empty')
    entry['models'] = models
    save_vault(vault)
    return models


def is_connected(vault, provider):
    entry = vault['providers'].get(provider, {})
    if provider == 'openai':
        return bool(entry.get('access_token') and entry.get('connection'))
    if provider == 'anthropic':
        return bool(entry.get('api_key') and entry.get('connection'))
    if provider == 'gemini':
        return bool(entry.get('api_key') and entry.get('connection'))
    if provider == 'gigachat':
        return bool(entry.get('auth_key') and entry.get('connection'))
    return False


def provider_summary(vault, provider):
    entry = vault['providers'].get(provider, {})
    connected = is_connected(vault, provider)
    hint = ''
    if provider == 'openai':
        hint = entry.get('email', '') if connected else ''
    elif provider in ('anthropic', 'gemini'):
        hint = entry.get('hint', '') if connected else ''
    elif provider == 'gigachat':
        hint = entry.get('scope', GIGACHAT_SCOPES[0]) if connected else ''
    out = dict(
        id=provider,
        label=PROVIDER_LABELS[provider],
        connected=connected,
        hint=hint,
        connection=entry.get('connection', '') if connected else '',
        models=entry.get('models', []) if connected else [],
    )
    if provider == 'gigachat':
        out['scope'] = entry.get('scope', GIGACHAT_SCOPES[0])
        out['insecure_tls'] = bool(entry.get('insecure_tls', False))
    return out


def all_summaries(vault):
    return {p: provider_summary(vault, p) for p in PROVIDERS}


def refresh_catalog(vault, provider):
    if provider == 'openai':
        return catalog_openai(vault)
    if provider == 'anthropic':
        return catalog_anthropic(vault)
    if provider == 'gemini':
        return catalog_gemini(vault)
    if provider == 'gigachat':
        return catalog_gigachat(vault)
    raise Problem('request')


def normalize_provider(value):
    p = str(value or 'openai').lower()
    if p not in PROVIDERS:
        raise Problem('request')
    return p


def clean_messages(msg):
    model = msg.get('model')
    effort = msg.get('effort', '')
    history = msg.get('input')
    system = msg.get('system', '')
    if not isinstance(model, str) or not model or len(model) > 200 or effort not in ('', *EFFORTS):
        raise Problem('model')
    if not isinstance(history, list) or not history or len(history) % 2 == 0:
        raise Problem('request')
    if not isinstance(system, str):
        raise Problem('request')
    system = system.strip()[:MAX_SYSTEM_CHARS]
    clean = []
    for i, item in enumerate(history):
        role = 'assistant' if i % 2 else 'user'
        if not isinstance(item, dict) or item.get('role') != role or not isinstance(item.get('content'), str) or not item['content'].strip():
            raise Problem('request')
        clean.append(dict(role=role, content=item['content']))
    return model, effort, clean, system


IMAGE_MIMES = ('image/png', 'image/jpeg', 'image/webp', 'image/gif')
MAX_IMAGES = 4
MAX_IMAGE_BYTES = 1_200_000
MAX_FILES = 3
MAX_FILE_BYTES = 1_200_000
MAX_ZIP_UNCOMPRESSED = 4_000_000
MAX_EXTRACTED_CHARS = 24_000
XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'


def extract_xlsx_text(raw):
    """Extract worksheet rows from .xlsx using stdlib zipfile + ElementTree (zip-bomb capped)."""
    out = []
    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        total_uncompressed = sum(info.file_size for info in zf.infolist())
        if total_uncompressed > MAX_ZIP_UNCOMPRESSED:
            raise Problem('size')
        shared = []
        if 'xl/sharedStrings.xml' in zf.namelist():
            root = ET.fromstring(zf.read('xl/sharedStrings.xml'))
            ns = {'s': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
            for si in root.findall('.//s:si', ns):
                texts = [t.text or '' for t in si.findall('.//s:t', ns)]
                shared.append(''.join(texts))
        sheets = sorted(n for n in zf.namelist() if re.match(r'^xl/worksheets/sheet\d+\.xml$', n))[:5]
        for sname in sheets:
            root = ET.fromstring(zf.read(sname))
            ns = {'s': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
            rows_txt = []
            for row in root.findall('.//s:sheetData/s:row', ns)[:200]:
                vals = []
                for c in row.findall('s:c', ns):
                    t = c.attrib.get('t', '')
                    v_el = c.find('s:v', ns)
                    is_el = c.find('s:is', ns)
                    if t == 's' and v_el is not None and v_el.text and v_el.text.isdigit():
                        idx = int(v_el.text)
                        vals.append(shared[idx] if idx < len(shared) else '')
                    elif t == 'inlineStr' and is_el is not None:
                        vals.append(''.join(tn.text or '' for tn in is_el.findall('.//s:t', ns)))
                    elif v_el is not None and v_el.text:
                        vals.append(v_el.text)
                    else:
                        vals.append('')
                if any(v.strip() for v in vals):
                    rows_txt.append(' | '.join(v.replace('\n', ' ').strip() for v in vals))
            if rows_txt:
                label = Path(sname).stem
                out.append(f'Лист {label}:\n' + '\n'.join(rows_txt))
    return '\n\n'.join(out)[:MAX_EXTRACTED_CHARS]


def extract_docx_text(raw):
    """Extract paragraph text from .docx using stdlib zipfile + ElementTree (zip-bomb capped)."""
    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        total_uncompressed = sum(info.file_size for info in zf.infolist())
        if total_uncompressed > MAX_ZIP_UNCOMPRESSED:
            raise Problem('size')
        if 'word/document.xml' not in zf.namelist():
            return ''
        root = ET.fromstring(zf.read('word/document.xml'))
        ns = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
        paras = []
        for p in root.findall('.//w:body//w:p', ns)[:1000]:
            line = ''.join(t.text or '' for t in p.findall('.//w:t', ns)).strip()
            if line:
                paras.append(line)
    return '\n'.join(paras)[:MAX_EXTRACTED_CHARS]


def clean_files(msg):
    """Return (pdf_files, text_appendix) from optional msg['files']."""
    raw_list = msg.get('files')
    if not raw_list:
        return [], ''
    if not isinstance(raw_list, list) or len(raw_list) > MAX_FILES:
        raise Problem('request')
    pdfs = []
    text_blocks = []
    total = 0
    for item in raw_list:
        if not isinstance(item, dict):
            raise Problem('request')
        name = re.sub(r'[\r\n\t]+', ' ', str(item.get('name') or 'file')).strip()[:120] or 'file'
        mime = str(item.get('mime') or '').strip().lower()
        lower = name.lower()
        text_val = item.get('text')
        if isinstance(text_val, str) and text_val.strip():
            snippet = text_val[:MAX_EXTRACTED_CHARS]
            text_blocks.append(f'--- Файл: {name} ---\n{snippet}')
            continue
        data = item.get('data')
        if not isinstance(data, str) or not data:
            raise Problem('request')
        try:
            decoded = base64.b64decode(data, validate=True)
        except Exception:
            raise Problem('request') from None
        total += len(decoded)
        if not decoded or total > MAX_FILE_BYTES:
            raise Problem('size')
        if mime == 'application/pdf' or lower.endswith('.pdf'):
            pdfs.append((name, data))
        elif mime == XLSX_MIME or lower.endswith('.xlsx'):
            try:
                extracted = extract_xlsx_text(decoded)
            except Problem:
                raise
            except Exception:
                raise Problem('request') from None
            if extracted:
                text_blocks.append(f'--- Таблица: {name} ---\n{extracted}')
        elif mime == DOCX_MIME or lower.endswith('.docx'):
            try:
                extracted = extract_docx_text(decoded)
            except Problem:
                raise
            except Exception:
                raise Problem('request') from None
            if extracted:
                text_blocks.append(f'--- Документ: {name} ---\n{extracted}')
        else:
            decoded_txt = decoded.decode('utf-8', errors='replace')[:MAX_EXTRACTED_CHARS]
            if decoded_txt.strip():
                text_blocks.append(f'--- Файл: {name} ---\n{decoded_txt}')
    return pdfs, '\n\n'.join(text_blocks)


def clean_images(msg):
    raw_list = msg.get('images')
    if not raw_list:
        return []
    if not isinstance(raw_list, list) or len(raw_list) > MAX_IMAGES:
        raise Problem('request')
    out = []
    total = 0
    for item in raw_list:
        if not isinstance(item, dict):
            raise Problem('request')
        mime = str(item.get('mime') or '').strip().lower()
        data = item.get('data')
        if mime not in IMAGE_MIMES or not isinstance(data, str) or not data:
            raise Problem('request')
        try:
            decoded = base64.b64decode(data, validate=True)
        except Exception:
            raise Problem('request') from None
        total += len(decoded)
        if not decoded or total > MAX_IMAGE_BYTES:
            raise Problem('size')
        out.append((mime, data))
    return out


def request_body(msg):
    """Build OpenAI Responses API payload (with optional images, PDFs, and extracted documents)."""
    model, effort, clean, system = clean_messages(msg)
    images = clean_images(msg)
    pdfs, text_appendix = clean_files(msg)
    if text_appendix:
        clean[-1] = {'role': 'user', 'content': clean[-1]['content'] + '\n\n' + text_appendix}
    if images or pdfs:
        content = [{'type': 'input_text', 'text': clean[-1]['content']}]
        for name, data in pdfs:
            content.append({'type': 'input_file', 'filename': name, 'file_data': f'data:application/pdf;base64,{data}'})
        for mime, data in images:
            content.append({'type': 'input_image', 'image_url': f'data:{mime};base64,{data}'})
        clean[-1] = {'role': 'user', 'content': content}
    body = dict(model=model, input=clean, store=False, stream=True)
    if system:
        body['instructions'] = system
    if effort:
        body['reasoning'] = dict(effort=effort)
    return body


def anthropic_request_body(msg):
    model, effort, clean, system = clean_messages(msg)
    images = clean_images(msg)
    pdfs, text_appendix = clean_files(msg)
    if text_appendix:
        clean[-1] = {'role': 'user', 'content': clean[-1]['content'] + '\n\n' + text_appendix}
    if images or pdfs:
        content = []
        for _name, data in pdfs:
            content.append({'type': 'document', 'source': {'type': 'base64', 'media_type': 'application/pdf', 'data': data}})
        for mime, data in images:
            content.append({'type': 'image', 'source': {'type': 'base64', 'media_type': mime, 'data': data}})
        content.append({'type': 'text', 'text': clean[-1]['content']})
        clean[-1] = {'role': 'user', 'content': content}
    body = dict(model=model, max_tokens=16384, messages=clean, stream=True)
    if system:
        body['system'] = system
    if effort:
        body['output_config'] = dict(effort=effort)
    return body


def gemini_request_body(msg):
    model, effort, clean, system = clean_messages(msg)
    images = clean_images(msg)
    pdfs, text_appendix = clean_files(msg)
    if text_appendix:
        clean[-1] = {'role': 'user', 'content': clean[-1]['content'] + '\n\n' + text_appendix}
    contents = [
        dict(role='model' if item['role'] == 'assistant' else 'user', parts=[dict(text=item['content'])])
        for item in clean
    ]
    for _name, data in pdfs:
        contents[-1]['parts'].append({'inlineData': {'mimeType': 'application/pdf', 'data': data}})
    for mime, data in images:
        contents[-1]['parts'].append({'inlineData': {'mimeType': mime, 'data': data}})
    body = dict(contents=contents)
    if system:
        body['systemInstruction'] = dict(parts=[dict(text=system)])
    if effort:
        if '2.5' in model.lower():
            budgets = {'none': 0, 'minimal': 512, 'low': 1024, 'medium': 8192, 'high': 24576, 'xhigh': 24576, 'max': 24576}
            body['generationConfig'] = dict(thinkingConfig=dict(includeThoughts=True, thinkingBudget=budgets.get(effort, 8192)))
        else:
            lvl = effort if effort in ('minimal', 'low', 'medium', 'high') else 'high'
            body['generationConfig'] = dict(thinkingConfig=dict(includeThoughts=True, thinkingLevel=lvl))
    return body


def gigachat_request_body(msg):
    model, effort, clean, system = clean_messages(msg)
    _pdfs, text_appendix = clean_files(msg)
    if text_appendix:
        clean[-1] = {'role': 'user', 'content': clean[-1]['content'] + '\n\n' + text_appendix}
    messages = ([dict(role='system', content=system)] if system else []) + clean
    body = dict(model=model, messages=messages, stream=True)
    if effort:
        body['reasoning_effort'] = effort
    return body


def events(lines):
    block = []
    for line in lines:
        if line.startswith(b'data:'):
            block.append(line[5:].lstrip())
        elif not line and block:
            data = b'\n'.join(block)
            block.clear()
            if data == b'[DONE]':
                return
            yield json.loads(data)
    if block and block != [b'[DONE]']:
        yield json.loads(b'\n'.join(block))


def usage_dict(inp=None, out=None):
    res = {}
    if isinstance(inp, (int, float)) and inp >= 0:
        res['input_tokens'] = int(inp)
    if isinstance(out, (int, float)) and out >= 0:
        res['output_tokens'] = int(out)
    return res


def elapsed_since(started):
    return max(0, int((time.monotonic() - started) * 1000))


def stream_openai(lines, started=None):
    t0 = time.monotonic() if started is None else started
    written = 0
    for event in events(lines):
        kind = event.get('type')
        response = event.get('response') or {}
        if kind in ('response.reasoning_summary_text.delta', 'response.reasoning_text.delta'):
            delta = event.get('delta', '')
            if delta:
                emit('thinking', text=delta)
        elif kind == 'response.reasoning_summary_part.added':
            emit('thinking', text='')
        elif kind in ('response.output_text.delta', 'response.refusal.delta'):
            delta = event.get('delta', '')
            written += len(delta)
            if delta:
                emit('delta', text=delta)
        elif kind == 'response.completed':
            if response.get('status', 'completed') != 'completed':
                raise Problem('interrupted')
            if not written:
                for item in response.get('output', []):
                    for part in item.get('content', []):
                        if part.get('type') in ('output_text', 'refusal'):
                            value = part.get('text') or part.get('refusal')
                            if value:
                                emit('delta', text=value)
                                written += len(value)
            if written:
                u = response.get('usage') or {}
                return emit('done', usage=usage_dict(u.get('input_tokens'), u.get('output_tokens')), elapsed_ms=elapsed_since(t0))
            raise Problem('noText')
        elif kind in ('response.failed', 'error'):
            raise Problem(error_code(response.get('error') or event.get('error') or event))
        elif kind == 'response.incomplete':
            raise Problem('interrupted')
    raise Problem('interrupted')


def stream_anthropic(lines, started=None):
    t0 = time.monotonic() if started is None else started
    written = 0
    in_tok = None
    out_tok = None
    stopped = False
    for event in events(lines):
        kind = event.get('type')
        if kind == 'message_start':
            msg = event.get('message') or {}
            u = msg.get('usage') or {}
            if 'input_tokens' in u:
                in_tok = u.get('input_tokens')
        elif kind == 'content_block_start':
            block = event.get('content_block') or {}
            if block.get('type') == 'thinking':
                emit('thinking', text='')
        elif kind == 'content_block_delta':
            delta = event.get('delta') or {}
            dtype = delta.get('type')
            if dtype == 'text_delta':
                text = delta.get('text', '')
                if text:
                    written += len(text)
                    emit('delta', text=text)
            elif dtype == 'thinking_delta':
                text = delta.get('thinking', '')
                if text:
                    emit('thinking', text=text)
        elif kind == 'message_delta':
            u = event.get('usage') or {}
            if 'output_tokens' in u:
                out_tok = u.get('output_tokens')
        elif kind == 'message_stop':
            stopped = True
            break
        elif kind == 'error':
            raise Problem(error_code(event.get('error') or event))
    if not stopped:
        raise Problem('interrupted')
    if not written:
        raise Problem('noText')
    return emit('done', usage=usage_dict(in_tok, out_tok), elapsed_ms=elapsed_since(t0))


def stream_gemini(lines, started=None):
    t0 = time.monotonic() if started is None else started
    written = 0
    in_tok = None
    out_tok = None
    for event in events(lines):
        if event.get('error'):
            raise Problem(error_code(event.get('error')))
        for cand in event.get('candidates') or []:
            content = cand.get('content') or {}
            for part in content.get('parts') or []:
                text = part.get('text')
                if not text:
                    continue
                if part.get('thought') is True:
                    emit('thinking', text=text)
                else:
                    written += len(text)
                    emit('delta', text=text)
        um = event.get('usageMetadata') or {}
        if 'promptTokenCount' in um:
            in_tok = um.get('promptTokenCount')
        cand_tok = um.get('candidatesTokenCount')
        thought_tok = um.get('thoughtsTokenCount') or 0
        if cand_tok is not None:
            out_tok = int(cand_tok) + int(thought_tok)
    if not written:
        raise Problem('noText')
    return emit('done', usage=usage_dict(in_tok, out_tok), elapsed_ms=elapsed_since(t0))


def stream_gigachat(lines, started=None):
    t0 = time.monotonic() if started is None else started
    written = 0
    in_tok = None
    out_tok = None
    finished = False
    for event in events(lines):
        if event.get('error'):
            raise Problem(error_code(event.get('error')))
        choices = event.get('choices') or []
        if choices:
            choice = choices[0] or {}
            delta = choice.get('delta') or {}
            reasoning = delta.get('reasoning_content')
            if reasoning:
                emit('thinking', text=reasoning)
            content = delta.get('content')
            if content:
                written += len(content)
                emit('delta', text=content)
            if choice.get('finish_reason'):
                finished = True
        u = event.get('usage') or {}
        if 'prompt_tokens' in u:
            in_tok = u.get('prompt_tokens')
        if 'completion_tokens' in u:
            out_tok = u.get('completion_tokens')
    if not written:
        raise Problem('noText' if finished else 'interrupted')
    return emit('done', usage=usage_dict(in_tok, out_tok), elapsed_ms=elapsed_since(t0))


def signout_provider(vault, provider, connection):
    entry = vault['providers'][provider]
    if connection and entry.get('connection') and connection != entry.get('connection'):
        raise Problem('changed')
    confirmed = True
    if provider == 'openai':
        if entry.get('refresh_token') and entry.get('client_id'):
            confirmed = False
            for attempt in range(2):
                try:
                    with NET.post(
                        AUTH + '/api/accounts/oauth/revoke',
                        data=dict(
                            client_id=entry['client_id'],
                            token_type_hint='refresh_token',
                            token=entry['refresh_token'],
                        ),
                        timeout=(5, 8),
                        allow_redirects=False,
                    ) as r:
                        confirmed = r.status_code == 200
                        if r.status_code < 500:
                            break
                except requests.RequestException:
                    pass
                if attempt == 0:
                    time.sleep(1)
        vault['providers']['openai'] = {k: entry[k] for k in ('host', 'client_id', 'sub') if k in entry}
    else:
        vault['providers'][provider] = {}
    save_vault(vault)
    emit('signedOut', provider=provider, confirmed=confirmed, providers=all_summaries(vault))


def emit_ready(vault, provider, models):
    entry = vault['providers'][provider]
    hint = entry.get('email', '') if provider == 'openai' else entry.get('hint', '')
    emit(
        'ready',
        provider=provider,
        models=models,
        connection=entry.get('connection', ''),
        account=hint,
        providers=all_summaries(vault),
    )


def voice_summary(vault):
    v = vault.get('voice') or {}
    return {
        'groq_connected': bool(v.get('groq_api_key')),
        'groq_hint': str(v.get('groq_hint') or ''),
    }


def build_win_input_struct():
    """Return Win32 INPUT ctypes struct with exact 40-byte x64 / 28-byte x86 layout."""
    ulong_ptr = ctypes.c_uint64 if ctypes.sizeof(ctypes.c_void_p) == 8 else ctypes.c_uint32

    class MOUSEINPUT(ctypes.Structure):
        _fields_ = [
            ('dx', ctypes.c_long),
            ('dy', ctypes.c_long),
            ('mouseData', ctypes.c_ulong),
            ('dwFlags', ctypes.c_ulong),
            ('time', ctypes.c_ulong),
            ('dwExtraInfo', ulong_ptr),
        ]

    class KEYBDINPUT(ctypes.Structure):
        _fields_ = [
            ('wVk', ctypes.c_ushort),
            ('wScan', ctypes.c_ushort),
            ('dwFlags', ctypes.c_ulong),
            ('time', ctypes.c_ulong),
            ('dwExtraInfo', ulong_ptr),
        ]

    class HARDWAREINPUT(ctypes.Structure):
        _fields_ = [
            ('uMsg', ctypes.c_ulong),
            ('wParamL', ctypes.c_ushort),
            ('wParamH', ctypes.c_ushort),
        ]

    class _INPUT_UNION(ctypes.Union):
        _fields_ = [
            ('mi', MOUSEINPUT),
            ('ki', KEYBDINPUT),
            ('hi', HARDWAREINPUT),
        ]

    class INPUT(ctypes.Structure):
        _fields_ = [
            ('type', ctypes.c_ulong),
            ('u', _INPUT_UNION),
        ]

    return INPUT, KEYBDINPUT


def trigger_windows_dictation():
    """Open built-in Windows 10/11 voice typing (Win+H) via staged SendInput."""
    if sys.platform != 'win32':
        raise Problem('voice_unavailable')
    time.sleep(0.09)

    INPUT, KEYBDINPUT = build_win_input_struct()
    input_keyboard = 1
    keyeventf_extended = 0x0001
    keyeventf_keyup = 0x0002
    vk_lwin = 0x5B
    vk_h = 0x48

    def make_key(vk, flags):
        inp = INPUT()
        inp.type = input_keyboard
        inp.u.ki = KEYBDINPUT(vk, 0, flags, 0, 0)
        return inp

    win_down = (INPUT * 1)(make_key(vk_lwin, keyeventf_extended))
    h_tap = (INPUT * 2)(make_key(vk_h, 0), make_key(vk_h, keyeventf_keyup))
    win_up = (INPUT * 1)(make_key(vk_lwin, keyeventf_extended | keyeventf_keyup))

    sent_win_down = ctypes.windll.user32.SendInput(1, win_down, ctypes.sizeof(INPUT))
    if sent_win_down != 1:
        raise Problem('voice_unavailable')
    try:
        time.sleep(0.025)
        sent_h = ctypes.windll.user32.SendInput(2, h_tap, ctypes.sizeof(INPUT))
        if sent_h != 2:
            raise Problem('voice_unavailable')
        time.sleep(0.025)
    finally:
        sent_win_up = ctypes.windll.user32.SendInput(1, win_up, ctypes.sizeof(INPUT))
    if sent_win_up != 1:
        raise Problem('voice_unavailable')


def handle_win_dictate():
    trigger_windows_dictation()
    emit('dictate_triggered')


def handle_voice_config(msg):
    action = str(msg.get('action') or '').strip()
    if action == 'connect_groq':
        api_key = str(msg.get('api_key') or '').strip()
        if not api_key or len(api_key) > 500 or re.search(r'\s', api_key):
            raise Problem('auth_key')
        # Validate live outside the vault mutex so network latency never blocks other tabs.
        with NET.get(
            GROQ_API + '/models',
            headers={'Authorization': 'Bearer ' + api_key},
            allow_redirects=False,
            timeout=(10, 20),
        ) as r:
            if r.status_code in (401, 403):
                raise Problem('auth_key')
            check(r)
        with locked():
            vault = load_vault()
            voice = vault.setdefault('voice', {})
            voice['groq_api_key'] = api_key
            voice['groq_hint'] = mask_secret(api_key)
            save_vault(vault)
            return emit('voice_ready', voice=voice_summary(vault))
    if action == 'disconnect_groq':
        with locked():
            vault = load_vault()
            vault['voice'] = {}
            save_vault(vault)
            return emit('voice_ready', voice=voice_summary(vault))
    raise Problem('request')


def handle_status(msg):
    requested = msg.get('provider')
    target = normalize_provider(requested) if requested else None
    with locked():
        vault = load_vault()
        active = target if (target and is_connected(vault, target)) else None
        if not active:
            for p in PROVIDERS:
                if is_connected(vault, p):
                    active = p
                    break
        vs = voice_summary(vault)
        if active:
            try:
                refresh_catalog(vault, active)
            except Problem as ex:
                summary = all_summaries(vault)
                summary[active]['error'] = str(ex)
                return emit('providers', providers=summary, active=active, voice=vs)
        emit('providers', providers=all_summaries(vault), active=active or '', voice=vs)


def handle_login():
    with locked():
        vault = load_vault()
        account = vault['providers']['openai']
        if not account.get('host'):
            account['host'] = 'urn:uuid:' + str(uuid.uuid4())
            save_vault(vault)
        authorize_openai(vault)
        models = catalog_openai(vault)
        emit_ready(vault, 'openai', models)


def handle_connect(msg):
    provider = normalize_provider(msg.get('provider'))
    if provider == 'openai':
        return handle_login()
    with locked():
        vault = load_vault()
        if provider in ('anthropic', 'gemini'):
            api_key = str(msg.get('api_key') or '').strip()
            if not api_key or len(api_key) > 500 or re.search(r'\s', api_key):
                raise Problem('auth_key')
            candidate = {
                'api_key': api_key,
                'hint': mask_secret(api_key),
                'connection': secrets.token_hex(16),
                'models': [],
            }
            old = vault['providers'][provider]
            vault['providers'][provider] = candidate
            try:
                models = catalog_anthropic(vault) if provider == 'anthropic' else catalog_gemini(vault)
            except Exception:
                vault['providers'][provider] = old
                raise
            emit_ready(vault, provider, models)
            return
        if provider == 'gigachat':
            auth_key = normalize_gigachat_key(msg.get('auth_key'))
            scope = str(msg.get('scope') or GIGACHAT_SCOPES[0])
            if scope not in GIGACHAT_SCOPES:
                raise Problem('request')
            insecure_tls = bool(msg.get('insecure_tls', False))
            token, expires = fetch_gigachat_token(auth_key, scope, insecure_tls)
            old = vault['providers']['gigachat']
            vault['providers']['gigachat'] = {
                'auth_key': auth_key,
                'scope': scope,
                'insecure_tls': insecure_tls,
                'access_token': token,
                'expires': expires,
                'hint': scope,
                'connection': secrets.token_hex(16),
                'models': [],
            }
            try:
                models = catalog_gigachat(vault)
            except Exception:
                vault['providers']['gigachat'] = old
                raise
            emit_ready(vault, 'gigachat', models)


def handle_models(msg):
    provider = normalize_provider(msg.get('provider'))
    with locked():
        vault = load_vault()
        if not is_connected(vault, provider):
            raise Problem('login' if provider == 'openai' else 'auth_key')
        models = refresh_catalog(vault, provider)
        emit_ready(vault, provider, models)


def handle_logout(msg):
    provider = normalize_provider(msg.get('provider'))
    with locked():
        vault = load_vault()
        signout_provider(vault, provider, msg.get('connection'))


def handle_ask(msg):
    provider = normalize_provider(msg.get('provider'))
    started = time.monotonic()
    with locked():
        vault = load_vault()
        entry = vault['providers'][provider]
        if not is_connected(vault, provider):
            raise Problem('login' if provider == 'openai' else 'auth_key')
        if msg.get('connection') and msg.get('connection') != entry.get('connection'):
            raise Problem('changed')
        if provider == 'openai':
            entry = ensure_openai_token(vault)
        elif provider == 'gigachat':
            entry = ensure_gigachat_token(vault)
        # Copy credentials out before releasing mutex so streaming never blocks other tabs.
        creds = dict(entry)

    if provider == 'openai':
        headers = dict(access(creds), Accept='text/event-stream')
        with NET.post(
            API + '/responses',
            json=request_body(msg),
            headers=headers,
            allow_redirects=False,
            stream=True,
            timeout=(15, 180),
        ) as response:
            check(response)
            stream_openai(response.iter_lines(chunk_size=512), started)
    elif provider == 'anthropic':
        with NET.post(
            ANTHROPIC_API + '/messages',
            json=anthropic_request_body(msg),
            headers=anthropic_headers(creds, stream=True),
            allow_redirects=False,
            stream=True,
            timeout=(15, 180),
        ) as response:
            check(response)
            stream_anthropic(response.iter_lines(chunk_size=512), started)
    elif provider == 'gemini':
        body = gemini_request_body(msg)
        model_id = str(msg.get('model') or '').strip()
        if not re.match(r'^[A-Za-z0-9._-]+$', model_id):
            raise Problem('model')
        url = f'{GEMINI_API}/models/{model_id}:streamGenerateContent?alt=sse'
        headers = {
            'x-goog-api-key': creds['api_key'],
            'Content-Type': 'application/json',
            'Accept': 'text/event-stream',
        }
        with NET.post(url, json=body, headers=headers, allow_redirects=False, stream=True, timeout=(15, 180)) as response:
            check(response)
            stream_gemini(response.iter_lines(chunk_size=512), started)
    elif provider == 'gigachat':
        headers = dict(access(creds), Accept='text/event-stream')
        try:
            with NET.post(
                GIGACHAT_API + '/chat/completions',
                json=gigachat_request_body(msg),
                headers=headers,
                verify=not bool(creds.get('insecure_tls', False)),
                allow_redirects=False,
                stream=True,
                timeout=(15, 180),
            ) as response:
                check(response)
                stream_gigachat(response.iter_lines(chunk_size=512), started)
        except requests.exceptions.SSLError:
            raise Problem('tls') from None


def handle_transcribe(msg):
    """Transcribe recorded audio via Groq Whisper, Gemini, or OpenAI."""
    raw_provider = str(msg.get('provider') or '').strip().lower()
    if raw_provider not in ('groq', 'openai', 'gemini'):
        raise Problem('voice_unavailable')
    audio_b64 = msg.get('audio_b64')
    mime = str(msg.get('mime') or 'audio/webm').split(';')[0].strip()
    if not isinstance(audio_b64, str) or not audio_b64:
        raise Problem('request')
    try:
        raw = base64.b64decode(audio_b64, validate=True)
    except Exception:
        raise Problem('request') from None
    if not raw or len(raw) > 1_200_000:
        raise Problem('size')

    if raw_provider == 'groq':
        with locked():
            vault = load_vault()
            groq_key = (vault.get('voice') or {}).get('groq_api_key', '')
        if not groq_key:
            raise Problem('auth_key')
        ext = 'ogg' if 'ogg' in mime else ('mp4' if 'mp4' in mime else ('wav' if 'wav' in mime else 'webm'))
        with NET.post(
            GROQ_API + '/audio/transcriptions',
            headers={'Authorization': 'Bearer ' + groq_key},
            files={'file': (f'voice.{ext}', raw, mime)},
            data={'model': 'whisper-large-v3-turbo', 'response_format': 'json'},
            allow_redirects=False,
            timeout=(12, 60),
        ) as r:
            if r.status_code != 200:
                log_diag('groq_transcribe_failed', f'status={r.status_code}_mime={mime}_bytes={len(raw)}')
            if r.status_code in (401, 403):
                raise Problem('auth_key')
            check(r)
            text = str(r.json().get('text') or '').strip()
        return emit('transcript', text=text, provider='groq')

    provider = normalize_provider(raw_provider)
    if provider not in ('openai', 'gemini'):
        raise Problem('voice_unavailable')

    with locked():
        vault = load_vault()
        entry = vault['providers'][provider]
        if not is_connected(vault, provider):
            raise Problem('voice_unavailable')
        if provider == 'openai':
            entry = ensure_openai_token(vault)
        creds = dict(entry)

    if provider == 'openai':
        headers = access(creds)
        models_list = creds.get('models') or []
        req_model = str(msg.get('model') or '').strip()
        chosen = None
        if req_model and re.match(r'^[A-Za-z0-9._-]+$', req_model):
            chosen = next((m for m in models_list if isinstance(m, dict) and m.get('id') == req_model), None)
            chosen_id = req_model
        else:
            chosen = next((m for m in models_list if isinstance(m, dict) and m.get('id')), None)
            chosen_id = str(chosen.get('id')) if chosen else 'gpt-6.3-astra'

        # 1) Prefer Responses API with inline base64 input_audio (works on ChatGPT subscription OAuth tokens)
        resp_body = {
            'model': chosen_id,
            'store': False,
            'input': [{
                'role': 'user',
                'content': [
                    {'type': 'input_audio', 'audio_url': f'data:{mime};base64,{audio_b64}'},
                    {'type': 'input_text', 'text': 'Транскрибируй эту голосовую запись точно на языке оригинала. Верни только распознанный текст без кавычек и комментариев.'},
                ],
            }],
        }
        levels = (chosen or {}).get('levels') or []
        if levels:
            for fast_eff in ('none', 'minimal', 'low'):
                if fast_eff in levels:
                    resp_body['reasoning'] = {'effort': fast_eff}
                    break

        resp_status = 0
        try:
            with NET.post(
                API + '/responses',
                json=resp_body,
                headers=headers,
                allow_redirects=False,
                timeout=(12, 60),
            ) as r:
                resp_status = r.status_code
                if r.status_code == 200:
                    data = r.json()
                    text = str(data.get('output_text') or '').strip()
                    if not text:
                        parts = []
                        for item in data.get('output') or []:
                            for part in (item.get('content') or []) if isinstance(item, dict) else []:
                                if isinstance(part, dict) and part.get('type') in ('output_text', 'text') and part.get('text'):
                                    parts.append(str(part['text']))
                        text = ' '.join(parts).strip()
                    if text:
                        return emit('transcript', text=text, provider='openai')
        except requests.RequestException:
            resp_status = -1

        # 2) Fallback to dedicated /audio/transcriptions endpoint
        ext = 'ogg' if 'ogg' in mime else ('mp4' if 'mp4' in mime else 'webm')
        audio_status = 0
        for model_name in ('gpt-transcribe', 'gpt-4o-mini-transcribe', 'whisper-1'):
            try:
                with NET.post(
                    API + '/audio/transcriptions',
                    headers=headers,
                    files={'file': (f'voice.{ext}', raw, mime)},
                    data={'model': model_name, 'language': 'ru'},
                    allow_redirects=False,
                    timeout=(12, 60),
                ) as r:
                    audio_status = r.status_code
                    if r.status_code == 200:
                        text = str(r.json().get('text') or '').strip()
                        if text:
                            return emit('transcript', text=text, provider='openai')
                    if r.status_code in (401, 403):
                        break
                    if r.status_code in (400, 404):
                        continue
                    check(r)
            except requests.RequestException:
                audio_status = -1
                break
        log_diag('transcribe_openai_failed', f'responses={resp_status}_audio={audio_status}')
        raise Problem('voice_unavailable')

    # Gemini inlineData audio transcription
    url = f'{GEMINI_API}/models/gemini-2.5-flash:generateContent'
    body = {
        'contents': [{
            'role': 'user',
            'parts': [
                {'inlineData': {'mimeType': mime, 'data': audio_b64}},
                {'text': 'Транскрибируй это аудио максимально точно на языке оригинала. Верни только текст без кавычек и пояснений.'},
            ],
        }]
    }
    with NET.post(
        url,
        json=body,
        headers={'x-goog-api-key': creds['api_key'], 'Content-Type': 'application/json'},
        allow_redirects=False,
        timeout=(12, 60),
    ) as r:
        if r.status_code in (401, 403):
            raise Problem('voice_unavailable')
        check(r)
        data = r.json()
    text_parts = []
    for cand in data.get('candidates') or []:
        for part in (cand.get('content') or {}).get('parts') or []:
            if part.get('text'):
                text_parts.append(part['text'])
    return emit('transcript', text=' '.join(text_parts).strip(), provider='gemini')


def handle(msg):
    op = msg.get('op')
    if op == 'status':
        return handle_status(msg)
    if op == 'login':
        return handle_login()
    if op == 'connect':
        return handle_connect(msg)
    if op == 'models':
        return handle_models(msg)
    if op in ('logout', 'disconnect'):
        return handle_logout(msg)
    if op == 'ask':
        return handle_ask(msg)
    if op == 'transcribe':
        return handle_transcribe(msg)
    if op == 'win_dictate':
        return handle_win_dictate()
    if op == 'voice_config':
        return handle_voice_config(msg)
    raise Problem('request')


def read_exact(n):
    buf = bytearray()
    while len(buf) < n:
        chunk = sys.stdin.buffer.read(n - len(buf))
        if not chunk:
            raise EOFError
        buf.extend(chunk)
    return bytes(buf)


def stop_on_disconnect():
    # The browser closes the pipe when the user stops generation or closes the panel.
    try:
        sys.stdin.buffer.read(1)
    finally:
        os._exit(0)


def main():
    if msvcrt is not None:
        msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)
        msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)
    try:
        size = struct.unpack('<I', read_exact(4))[0]
        if size > MAX_PAYLOAD:
            raise Problem('size')
        msg = json.loads(read_exact(size))
        threading.Thread(target=stop_on_disconnect, daemon=True).start()
        handle(msg)
    except Problem as ex:
        emit('error', code=str(ex))
    except requests.exceptions.SSLError:
        emit('error', code='tls')
    except requests.RequestException:
        emit('error', code='network')
    except Exception:
        emit('error', code='internal')


if __name__ == '__main__':
    try:
        main()
    finally:
        # Don't wait on the stdin watcher once a terminal packet has been flushed.
        os._exit(0)
