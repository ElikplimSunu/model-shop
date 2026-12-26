# /// script
# requires-python = ">=3.12"
# dependencies = ["mcp==2.4.1", "openapi-spec-validator==0.9.0"]
# ///
"""Other programs and agents get what the page gets:  pnpm run build && uv run --quiet tools/test_api.py

Starts the built app with no AI, makes keys for itself, and reads three demo sets three ways: as the page does, through the
API (docs/API.md) and through MCP. The building, the .ifc file and the doubts must be the same each time. Then it checks what a
key may not do. It deletes only the drawings and keys it made. No API key and no cost.
"""
import asyncio, base64, json, os, re, signal, socket, subprocess, sys, time, urllib.error, urllib.request, uuid
from pathlib import Path

import httpx2
from mcp import Client
from mcp.client.streamable_http import streamable_http_client
from openapi_spec_validator import validate

ROOT = Path(__file__).resolve().parent.parent
SETS = [ROOT / 'public/samples/clinic-drawing/input.pdf', ROOT / 'public/samples/clinic-drawing-2/input.pdf', ROOT / 'benchmark/drawings/06-patchy.pdf']
MARK = f'test {uuid.uuid4().hex[:8]}'  # in the name of each key and page upload, so that nothing else is touched
with socket.socket() as s:
    s.bind(('127.0.0.1', 0))
    PORT = s.getsockname()[1]
APP = f'http://127.0.0.1:{PORT}'


def call(method, path, body=None, key=None, form=None, **headers):
    """One request: its status, and its answer read as JSON where it is JSON."""
    headers = {k.replace('_', '-'): v for k, v in headers.items()}
    if key:
        headers['Authorization'] = f'Bearer {key}'
    if form:
        edge = uuid.uuid4().hex
        body = b''.join(b'--%s\r\nContent-Disposition: form-data; name="%s"%s\r\n\r\n%s\r\n' % (edge.encode(), k.encode(), b'; filename="%s"' % v[0].encode() if isinstance(v, tuple) else b'', v[1] if isinstance(v, tuple) else v.encode()) for k, v in form.items()) + f'--{edge}--\r\n'.encode()
        headers['Content-Type'] = f'multipart/form-data; boundary={edge}'
    elif body is not None and not isinstance(body, bytes):
        body = json.dumps(body).encode()
    try:
        r = urllib.request.urlopen(urllib.request.Request(APP + path, body, headers, method=method), timeout=180)
    except urllib.error.HTTPError as e:
        r = e
    text = r.read().decode()
    return r.status, json.loads(text) if text and 'json' in r.headers['Content-Type'] else text, r.headers


def until(look, there, what):
    for _ in range(600):
        s = look()
        if there(s):
            return s
        time.sleep(0.3)
    sys.exit(f'{what} took too long: {s}')


def new_key(name, *limits):
    return subprocess.run(['node', ROOT / 'tools/keys.mjs', 'add', f'{MARK} {name}', *map(str, limits)], check=True, capture_output=True, text=True).stdout.strip()


def same_file(ifc):  # each writing has its own ids and its own time
    return re.sub(r"'[0-9A-Za-z_$]{22}'", "'id'", re.sub(r"'\d{4}-\d\d-\d\dT[^']*'", "'time'", re.sub(r'(?<=[(,])\d{10}(?=[,)])', 'time', ifc)))


def named(file):  # a building is called after its file, so all three send it under one name
    return f'{MARK} {file.name}'


def by_page(file):
    _, got, _ = call('POST', '/api/read-drawing', form={'file': (named(file), file.read_bytes()), 'here': '1'})
    path = f"/api/read-drawing?id={got['id']}"
    s = until(lambda: call('GET', path)[1], lambda s: s['stage'] == 'confirm' or s['done'], file.name)
    call('POST', path + '&action=go', {'floors': list(range(len(s['floors'])))})
    s = until(lambda: call('GET', path)[1], lambda s: s['done'], file.name)
    ifc = call('POST', '/api/building-ifc', s['building'])[1]
    call('DELETE', path)
    return s, ifc


def by_api(file, key):
    status, s, _ = call('POST', '/api/v1/drawings', key=key, form={'file': (named(file), file.read_bytes())})
    assert status == 201 and s['name'] == named(file) and not s['ai'], (status, s)
    path = f"/api/v1/drawings/{s['id']}"
    assert call('GET', path + '/building', key=key)[0] == 409  # not read yet
    until(lambda: call('GET', path, key=key)[1], lambda s: s['state'] in ('choose_floors', 'failed'), file.name)
    assert call('POST', path + '/read', {'floors': [99]}, key=key)[0] == 400
    assert call('POST', path + '/read', key=key)[0] == 202
    s = until(lambda: call('GET', path, key=key)[1], lambda s: s['state'] in ('read', 'failed'), file.name)
    assert s['state'] == 'read' and s['spent_usd'] == 0, s
    return s['id'], call('GET', path + '/building', key=key)[1], call('GET', path + '/ifc', key=key)[1], call('GET', path + '/doubts', key=key)[1]


async def by_mcp(file, key, mode):
    async with httpx2.AsyncClient(headers={'Authorization': f'Bearer {key}'}, timeout=180) as http, Client(streamable_http_client(f'{APP}/api/v1/mcp', http_client=http), mode=mode) as c:
        async def use(tool, **args):
            r = await c.call_tool(tool, args)
            assert not r.is_error, r.content
            return r.structured_content or r.content[0].resource.text
        tools = {t.name for t in (await c.list_tools()).tools}
        assert tools == {'send_drawing', 'drawing_progress', 'read_floors', 'get_building', 'get_doubts', 'get_ifc', 'list_drawings', 'delete_drawing'}, tools
        s = await use('send_drawing', name=named(file), content_base64=base64.b64encode(file.read_bytes()).decode())
        while s['state'] not in ('read', 'failed'):
            s = await use('read_floors' if s['state'] == 'choose_floors' else 'drawing_progress', id=s['id'])
            await asyncio.sleep(0.3)
        out = await use('get_building', id=s['id']), await use('get_ifc', id=s['id']), await use('get_doubts', id=s['id'])
        assert s['id'] in [d['id'] for d in (await use('list_drawings'))['drawings']]
        await use('delete_drawing', id=s['id'])
        gone = await c.call_tool('drawing_progress', {'id': s['id']})
        assert gone.is_error and 'no such drawing' in gone.content[0].text
        return c.protocol_version, *out


def same(a, b):
    """The same building, but for the day it was read."""
    return {**a, 'source': 0} == {**b, 'source': 0}


# a model server that is not there: AI readings can be asked for, and cost nothing
nowhere = ','.join(f'{job}=http://127.0.0.1:9/v1#none' for job in ('sort', 'walls', 'furniture'))
env = {**os.environ, 'ANTHROPIC_API_KEY': '', 'DRAWING_MODELS': nowhere, 'DRAWINGS_KEEP_DAYS': '', 'DRAWINGS_AT_ONCE': '2'}
server = subprocess.Popen(['node', ROOT / 'node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', str(PORT)], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True)
keys = {}
try:
    for name, *limits in (('main', '--requests', 10000), ('small', '--drawings', 1, '--requests', 8), ('paid', '--dollars', 2)):
        keys[name] = new_key(name, *limits)
    key, small, paid = keys.values()
    for _ in range(100):
        try:
            call('GET', '/api/v1/drawings')
            break
        except urllib.error.URLError:
            time.sleep(0.2)

    ids = []
    for file, mode in zip(SETS, ('2026-07-28', 'legacy', 'auto')):
        page, page_ifc = by_page(file)
        one, b, ifc, doubts = by_api(file, key)
        ids.append(one)
        spoke, mb, mifc, mdoubts = asyncio.run(by_mcp(file, key, mode))
        assert same(b, page['building']) and same(mb, page['building']), file.name
        assert b['name'] == Path(named(file)).stem, b['name']
        assert same_file(ifc) == same_file(page_ifc) == same_file(mifc) and ifc.startswith('ISO-10303-21;'), file.name
        unsure = sum(len(w) > 3 and w[3].get('sure') is False for lv in b['levels'] for w in lv['walls']) + sum(o.get('sure') is False for lv in b['levels'] for o in lv.get('openings', []))
        assert doubts == mdoubts and len(doubts['parts']) == unsure, (file.name, unsure, len(doubts['parts']))
        assert [f['not_sure_of'] for f in doubts['floors']] == [f['doubts'] for f in page['floors'] if f['doubts']]
        assert spoke == ('2025-11-25' if mode == 'legacy' else '2026-07-28'), spoke
        print(f'ok  {file.relative_to(ROOT)}: the page, the API and MCP ({spoke}) give the same building, .ifc file and {unsure} parts to check')

    # what a key may not do
    one = f'/api/v1/drawings/{ids[0]}'
    for bad in (None, 'ms_wrong'):
        status, said, headers = call('GET', '/api/v1/drawings', key=bad)
        assert status == 401 and headers['WWW-Authenticate'] == 'Bearer', said
    assert call('POST', '/api/v1/mcp', {'jsonrpc': '2.0', 'id': 1, 'method': 'tools/list'})[0] == 401
    assert call('GET', '/api/v1/drawings', key=key, Origin='https://elsewhere.example')[0] == 403
    assert [call(m, one + p, key=small)[0] for m, p in (('GET', ''), ('GET', '/building'), ('DELETE', ''))] == [404] * 3
    assert [d['id'] for d in call('GET', '/api/v1/drawings', key=key)[1]['drawings']] == ids[::-1]
    assert "FILE_SCHEMA(('IFC4'))" in call('GET', one + '/ifc?schema=IFC4', key=key)[1] and call('GET', one + '/ifc?schema=IFC5', key=key)[0] == 400
    print('ok  no key, a wrong key, another web page and another key\'s drawing are all refused')

    pdf = {'file': ('a.pdf', SETS[0].read_bytes())}
    assert call('POST', '/api/v1/drawings', key=small, form={'file': ('a.pdf', b'not a drawing')})[0] == 400  # and not counted
    status, first, _ = call('POST', '/api/v1/drawings', key=small, form=pdf)
    assert status == 201 and call('DELETE', f"/api/v1/drawings/{first['id']}", key=small)[0] == 200
    status, said, _ = call('POST', '/api/v1/drawings', key=small, form=pdf)
    assert status == 429 and '1 drawings a day' in said['error'], said  # deleting one does not give it back
    assert call('POST', '/api/v1/drawings', key=key, form={**pdf, 'ai': '1'})[0] == 403  # this key has no money for AI
    call('GET', '/api/v1/drawings', key=small)
    status, said, headers = call('GET', '/api/v1/drawings', key=small)
    assert status == 429 and 0 < int(headers['Retry-After']) <= 60, (status, said)
    print('ok  drawings a day and requests a minute stop where the key says')

    assert call('POST', '/api/v1/drawings', key=paid, form={**pdf, 'ai': '3'})[0] == 403
    assert call('POST', '/api/v1/drawings', key=paid, form={**pdf, 'ai': 'NaN'})[0] == 400
    status, s, _ = call('POST', '/api/v1/drawings', key=paid, form={**pdf, 'ai': '1.5'})
    assert status == 201 and s['ai'], s
    assert call('GET', '/api/v1/drawings', key=paid)[1]['left']['ai_usd'] == 0.5  # set aside before anything is spent
    assert call('POST', '/api/v1/drawings', key=paid, form={**pdf, 'ai': '1'})[0] == 403
    now = lambda: call('GET', f"/api/v1/drawings/{s['id']}", key=paid)[1]
    until(now, lambda s: s['state'] == 'choose_floors', 'the pages, which their own titles sort')
    assert call('POST', f"/api/v1/drawings/{s['id']}/read", {'floors': [0]}, key=paid)[0] < 300
    s = until(now, lambda s: s['state'] == 'failed', 'an AI reading with no AI')
    assert s['can_be_read_again'] and call('GET', '/api/v1/drawings', key=paid)[1]['left']['ai_usd'] == 2, s
    call('DELETE', f"/api/v1/drawings/{s['id']}", key=paid)
    print('ok  money for AI is set aside first, never more than the key has, and what was not spent comes back')

    # the description: a valid one, and every address in it is there
    spec = json.loads((ROOT / 'public/openapi.json').read_text())
    validate(spec)
    ways = 0
    for path, methods in spec['paths'].items():
        for method in methods:
            if method != 'parameters':
                status = call(method.upper(), '/api/v1' + path.replace('{id}', '1a2b3c-00000000'), key=key)[0]
                assert status == (404 if '{id}' in path else 400 if method == 'post' else 200), (method, path, status)
                ways += 1
    assert call('PUT', one, key=key)[2]['Allow'] == 'GET, DELETE' and call('GET', '/api/v1/mcp', key=key)[0] == 405 and call('GET', '/api/v1/x', key=key)[0] == 404
    print(f'ok  openapi.json is valid and all {ways} of its requests are answered')

    # the newest MCP says some things twice, in the headers and in the message: they must agree
    meta = {'_meta': {'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {}}}
    ask = lambda method, params={}, version='2026-07-28', **h: call('POST', '/api/v1/mcp', {'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': {**meta, **params}}, key=key, MCP_Protocol_Version=version, **{'Mcp_Method': method, **h})[:2]
    code = lambda got: (got[0], got[1]['error']['code'])
    assert ask('server/discover')[1]['result']['supportedVersions'][0] == '2026-07-28'
    assert code(ask('tools/list', Mcp_Method='tools/call')) == code(ask('tools/call', {'name': 'list_drawings'}, Mcp_Name='get_ifc')) == code(ask('tools/list', version='2025-11-25')) == (400, -32020)
    assert code(ask('tools/list', {'_meta': {'io.modelcontextprotocol/protocolVersion': '1900-01-01'}}, version='1900-01-01')) == (400, -32022)
    assert code(ask('resources/list')) == (404, -32601) and code(ask('tools/call', {'name': 'nothing'}, Mcp_Name='nothing')) == (400, -32602)
    assert call('POST', '/api/v1/mcp', {'jsonrpc': '2.0', 'method': 'notifications/initialized'}, key=key)[0] == 202
    assert call('POST', '/api/v1/mcp', b'{', key=key)[0] == 400
    print('ok  MCP requests that contradict themselves, or ask for what is not there, are refused as its rules say')
finally:
    for name, k in keys.items():  # each key deletes what it sent, and is then removed itself
        try:
            for d in call('GET', '/api/v1/drawings', key=k)[1].get('drawings', []):
                call('DELETE', f"/api/v1/drawings/{d['id']}", key=k)
        except OSError:
            pass
        subprocess.run(['node', ROOT / 'tools/keys.mjs', 'remove', f'{MARK} {name}'], capture_output=True)
    try:
        for d in call('GET', '/api/read-drawing?kept=1')[1]['drawings']:
            if d['name'].startswith(MARK):
                call('DELETE', f"/api/read-drawing?id={d['id']}")
    except OSError:
        pass
    os.killpg(server.pid, signal.SIGTERM)
