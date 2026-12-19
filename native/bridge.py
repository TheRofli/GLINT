"""Local native messaging host. One request per port, never persist a conversation."""
import base64
import hashlib
import hmac
import json
import msvcrt
import os
import re
import secrets
import struct
import sys
import tempfile
import threading
import time
import uuid
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

import jwt
import requests
import win32crypt
import win32event

AUTH = 'https://auth.openai.com'
API = 'https://api.openai.com/v1'
TOKEN = AUTH + '/api/accounts/oauth/token'
SCOPE = 'chatgpt.tokens.use.direct'
DYNAMIC = 'dynamic_agent_client'
DIRECTORY = Path(os.environ['LOCALAPPDATA']) / 'SearchGPTPanel'
ACCOUNT = DIRECTORY / 'account.bin'
NET = requests.Session()
NET.trust_env = False  # Never read credentials from netrc.
NET.headers['User-Agent'] = 'SearchGPTPanel/2.0'
EFFORTS = ('none','minimal','low','medium','high','xhigh','max')
MAX_PAYLOAD = 2_000_000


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
    # Serialize registration and refreshes across simultaneous search tabs.
    handle = win32event.CreateMutex(None, False, r'Local\SearchGPTPanel.OAuth.v2')
    rc = win32event.WaitForSingleObject(handle, 8000)
    if rc not in (0, 128):
        raise Problem('busy')
    try:
        yield
    finally:
        win32event.ReleaseMutex(handle)
        handle.Close()


def load():
    if not ACCOUNT.exists():
        return {}
    try:
        raw = win32crypt.CryptUnprotectData(ACCOUNT.read_bytes(), None, None, None, 1)[1]
        return json.loads(raw)
    except Exception:
        raise Problem('storage') from None


def save(state):
    try:
        DIRECTORY.mkdir(exist_ok=True, parents=True)
        sealed = win32crypt.CryptProtectData(json.dumps(state).encode(), 'Search GPT Panel', None, None, None, 1)
        with tempfile.NamedTemporaryFile(dir=DIRECTORY, delete=False) as f:
            f.write(sealed)
            f.flush()
            os.fsync(f.fileno())
        os.replace(f.name, ACCOUNT)
    except Exception:
        raise Problem('storage') from None


def error_code(err, status=0):
    if not isinstance(err, dict):
        err = {'code':err}
    code = str(err.get('code') or err.get('type') or '')
    if code in ('subscription_sharing_usage_limit_exceeded','insufficient_quota'):
        return 'limit'
    if code == 'subscription_sharing_usage_unavailable':
        return 'unavailable'
    if status == 401 or code in ('invalid_grant','invalid_token','token_expired'):
        return 'login'
    if status == 429 or code=='rate_limit_exceeded':
        return 'rate'
    if code in ('model_not_found','model_not_available') or err.get('param')=='model':
        return 'model'
    if 'reasoning' in str(err.get('param','')) or 'effort' in str(err.get('message','')).lower():
        return 'effort'
    if code in ('context_length_exceeded','input_too_large'):
        return 'size'
    if status==403:
        return 'denied'
    if status>=500:
        return 'server'
    return 'request'


def check(r):
    if r.status_code == 200:
        return
    try:
        err = r.json().get('error', {})
    except (ValueError, AttributeError):
        err = {}
    raise Problem(error_code(err, r.status_code))


def access(data):
    return {'Authorization':'Bearer ' + data['access_token']}


def exchange(**fields):
    with NET.post(TOKEN, data=dict(resource=API, **fields), allow_redirects=False, timeout=(12,35)) as res:
        check(res)
        return res.json()


def verify_id(raw, client, nonce, previous):
    try:
        head = jwt.get_unverified_header(raw)
        if head.get('alg') != 'RS256' or not head.get('kid'):
            raise Problem('identity')
        with NET.get(AUTH+'/.well-known/jwks.json', allow_redirects=False, timeout=(12,20)) as r:
            check(r)
            key = next(k for k in r.json()['keys'] if k['kid']==head['kid'] and k['kty']=='RSA')
        claims = jwt.decode(raw, jwt.PyJWK.from_dict(key).key, algorithms=['RS256'],
                            audience=client, issuer=AUTH, options={'require':['exp','sub','aud','iss','nonce']})
        if not hmac.compare_digest(claims['nonce'],nonce) or not claims['sub']:
            raise Problem('identity')
        if previous and previous != claims['sub']:
            raise Problem('identity')
        return claims
    except (KeyError, StopIteration, TypeError, ValueError, jwt.PyJWTError):
        raise Problem('identity') from None


def update_tokens(state, tokens):
    scope = tokens.get('scope', state.get('scope',''))
    if SCOPE not in scope.split():
        raise Problem('plan')
    if not tokens.get('access_token') or not tokens.get('refresh_token') or tokens.get('token_type','bearer').lower()!='bearer':
        raise Problem('login')
    state.update(access_token=tokens['access_token'], refresh_token=tokens['refresh_token'],
                 scope=scope, expires=time.time()+int(tokens['expires_in']))
    if tokens.get('id_token'):
        state['id_token'] = tokens['id_token']
    save(state)


def callback(query, state, client):
    params = parse_qs(query, keep_blank_values=True, max_num_fields=20)
    if len(params.get('state',[]))!=1 or not hmac.compare_digest(params['state'][0].encode(),state.encode()):
        return None
    if 'error' in params:
        return 'cancelled'
    issued = params.get('client_id', [client])
    code = params.get('code', [])
    if len(issued)!=1 or not issued[0] or issued[0]==DYNAMIC or (client and issued[0]!=client):
        return 'identity'
    if len(code)!=1 or not code[0]:
        return 'identity'
    return issued[0],code[0]


class LocalServer(HTTPServer):
    allow_reuse_address = False

    def handle_error(self, *args):
        pass


def authorize(account):
    state, nonce, verifier = (secrets.token_urlsafe(48) for _ in range(3))
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
    client = account.get('client_id')

    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            self.request.settimeout(4)
            super().setup()

        def log_message(self,*args):
            pass

        def do_GET(self):
            uri = urlsplit(self.path)
            if self.headers.get('Host')!=host or uri.path!='/auth/callback' or uri.netloc:
                return self.send_error(404)
            result = callback(uri.query,state,client)
            if not result:
                return self.send_error(400)
            self.server.result = result
            msg = ('Запрос на вход получен.' if isinstance(result,tuple) else 'Вход не завершён.')
            body = ('<!doctype html><meta charset="utf-8"><title>Поиск с GPT</title><h2>'+msg+
                    '</h2><p>Закрой эту вкладку и вернись к боковой панели в поиске.</p>').encode()
            self.send_response(200)
            self.send_header('Content-Type','text/html; charset=utf-8')
            self.send_header('Cache-Control','no-store')
            self.send_header('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'")
            self.send_header('Referrer-Policy','no-referrer')
            self.end_headers()
            self.wfile.write(body)

    with LocalServer(('127.0.0.1',0),Handler) as server:
        server.timeout = 1
        server.result = None
        host = '127.0.0.1:'+str(server.server_port)
        redirect = 'http://'+host+'/auth/callback'
        args = dict(client_id=client or DYNAMIC, ext_agent_host_id=account['host'], response_type='code',
                    redirect_uri=redirect, resource=API, state=state, nonce=nonce, code_challenge=challenge,
                    code_challenge_method='S256',scope='openid profile email offline_access resource.invoke '+SCOPE)
        if not client:
            args['agent_name_hint']='Поиск с GPT'
        os.startfile(AUTH+'/api/accounts/authorize?'+urlencode(args))
        deadline = time.monotonic()+300
        while not server.result and time.monotonic()<deadline:
            server.handle_request()
        if not isinstance(server.result,tuple):
            raise Problem(server.result or 'expired')
        issued,code = server.result
    tokens = exchange(grant_type='authorization_code',client_id=issued,code=code,
                      code_verifier=verifier,redirect_uri=redirect)
    claims = verify_id(tokens.get('id_token',''),issued,nonce,account.get('sub') if client else None)
    account.update(client_id=issued, sub=claims['sub'], email=claims.get('email',''),
                   connection=secrets.token_hex(16))
    update_tokens(account,tokens)


def signout(state):
    confirmed = True
    if state.get('refresh_token'):
        confirmed = False
        for attempt in range(2):
            try:
                with NET.post(AUTH+'/api/accounts/oauth/revoke',
                              data=dict(client_id=state['client_id'],token_type_hint='refresh_token',
                                        token=state['refresh_token']), timeout=(5,8), allow_redirects=False) as r:
                    confirmed = r.status_code==200
                    if r.status_code<500:
                        break
            except requests.RequestException:
                pass
            if attempt==0:
                time.sleep(1)
    if state:
        save({k:state[k] for k in ('host','client_id','sub') if k in state})
    emit('signedOut', confirmed=confirmed)


def account_for(op, connection):
    with locked():
        account = load()
        if op in ('ask','logout') and connection != account.get('connection'):
            raise Problem('changed')
        if op=='logout':
            signout(account)
            return
        if op=='login':
            if not account.get('host'):
                account['host']='urn:uuid:'+str(uuid.uuid4())
                save(account)
            authorize(account)
        if not account.get('access_token'):
            if op=='ask':
                raise Problem('login')
            emit('signedOut',confirmed=True)
            return
        if account['expires']<=time.time()+60:
            replacement = exchange(grant_type='refresh_token',client_id=account['client_id'],
                                   refresh_token=account['refresh_token'])
            update_tokens(account,replacement)
        return account


def levels(row):
    # Prefer the exact account catalog. Older catalogs can lack effort metadata.
    keys = ('supported_reasoning_levels','supported_reasoning_efforts','supportedReasoningEfforts',
            'supportedReasoningLevels','reasoning_efforts','reasoning_levels')
    for key in keys:
        choices = row.get(key)
        if isinstance(choices, list):
            values = [i.get('effort') or i.get('reasoningEffort') or i.get('value') or i.get('level')
                      if isinstance(i,dict) else i for i in choices]
            return [e for e in EFFORTS if e in values]
    slug = row['slug'].lower()
    if row.get('supports_reasoning') is False or 'instant' in slug or '-chat' in slug:
        return []
    if re.match(r'^gpt-6(?:\.1-terra|-luna)(?:-|$)',slug):
        return ['none','low','medium','high','xhigh','max']
    if re.match(r'^gpt-6(?:(?:\.3)?-astra|\.1-sol)(?:-|$)',slug):
        return ['low','medium','high','xhigh','max']
    if re.match(r'^gpt-(?:6|5\.[45])',slug) and '-pro' not in slug:
        return ['low','medium','high','xhigh']
    if re.match(r'^(gpt-5|o[34])',slug) and '-pro' not in slug:
        return ['low','medium','high']
    return []


def catalog(account):
    with NET.get(API+'/models', headers=access(account), timeout=(12,25), allow_redirects=False) as r:
        check(r)
        rows = r.json().get('models',[])
    models = []
    for row in rows:
        if row.get('visibility')!='list' or not row.get('slug'):
            continue
        models.append(dict(id=row['slug'],label=row.get('display_name') or row['slug'],levels=levels(row)))
    if not models:
        raise Problem('empty')
    emit('ready',models=models,connection=account['connection'],account=account.get('email',''))


def request_body(msg):
    model = msg.get('model')
    effort = msg.get('effort','')
    history = msg.get('input')
    if not isinstance(model,str) or not model or len(model)>200 or effort not in ('',*EFFORTS):
        raise Problem('model')
    if not isinstance(history,list) or not history or len(history)%2==0:
        raise Problem('request')
    clean = []
    for i, item in enumerate(history):
        role = 'assistant' if i%2 else 'user'
        if item.get('role')!=role or not isinstance(item.get('content'),str) or not item['content'].strip():
            raise Problem('request')
        clean.append(dict(role=role,content=item['content']))
    body = dict(model=model, input=clean, store=False,stream=True)
    if effort:
        body['reasoning'] = dict(effort=effort)
    return body


def events(lines):
    block = []
    for line in lines:
        if line.startswith(b'data:'):
            block.append(line[5:].lstrip())
        elif not line and block:
            data = b'\n'.join(block)
            block.clear()
            if data==b'[DONE]':
                return
            yield json.loads(data)
    if block and block!=[b'[DONE]']:
        yield json.loads(b'\n'.join(block))


def stream(lines):
    written = 0
    for event in events(lines):
        kind = event.get('type')
        response = event.get('response') or {}
        if kind in ('response.output_text.delta','response.refusal.delta'):
            delta = event.get('delta','')
            written += len(delta)
            if delta:
                emit('delta',text=delta)
        elif kind=='response.completed':
            if response.get('status','completed')!='completed':
                raise Problem('interrupted')
            if not written:
                for item in response.get('output',[]):
                    for part in item.get('content',[]):
                        if part.get('type') in ('output_text','refusal'):
                            value = part.get('text') or part.get('refusal')
                            if value:
                                emit('delta',text=value)
                                written += len(value)
            if written:
                return emit('done')
            raise Problem('noText')
        elif kind in ('response.failed','error'):
            raise Problem(error_code(response.get('error') or event.get('error') or event))
        elif kind=='response.incomplete':
            raise Problem('interrupted')
    raise Problem('interrupted')


def handle(msg):
    op = msg.get('op')
    if op not in ('login','status','logout','ask'):
        raise Problem('request')
    account = account_for(op,msg.get('connection'))
    if not account:
        return
    if op!='ask':
        return catalog(account)
    headers = dict(access(account), Accept='text/event-stream')
    with NET.post(API+'/responses', json=request_body(msg), headers=headers, allow_redirects=False,
                  stream=True,timeout=(15,180)) as response:
        check(response)
        stream(response.iter_lines(chunk_size=512))


def read_exact(n):
    buf = bytearray()
    while len(buf)<n:
        chunk = sys.stdin.buffer.read(n-len(buf))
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
    msvcrt.setmode(sys.stdin.fileno(),os.O_BINARY)
    msvcrt.setmode(sys.stdout.fileno(),os.O_BINARY)
    try:
        size = struct.unpack('<I',read_exact(4))[0]
        if size>MAX_PAYLOAD:
            raise Problem('size')
        msg = json.loads(read_exact(size))
        threading.Thread(target=stop_on_disconnect,daemon=True).start()
        handle(msg)
    except Problem as ex:
        emit('error',code=str(ex))
    except requests.RequestException:
        emit('error',code='network')
    except Exception:
        emit('error',code='internal')


if __name__=='__main__':
    try:
        main()
    finally:
        # Don't wait on the stdin watcher once a terminal packet has been flushed.
        os._exit(0)
