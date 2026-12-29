"""Local integration relay for testing reconnect. No real credentials or devices."""
import asyncio,json
import websockets
from websockets.asyncio.server import serve

attempt=0
async def handler(ws):
    global attempt
    try:
        hello=json.loads(await asyncio.wait_for(ws.recv(),2))
        print('HELLO role=',hello.get('role'),flush=True)
        if hello.get('role')!='control':
            await ws.close()
            return
        attempt+=1
        this=attempt
        assert hello=={'type':'hello','role':'control','code':'111111','secret':'mock-secret'}
        if this==2:
            await ws.send(json.dumps({'type':'error','code':'host_offline'}))
            await ws.close()
            return
        await ws.send(json.dumps({'type':'ready','paired':True,'access_level':'admin'}))
        if this==1:
            await asyncio.sleep(.2)
            await ws.send(json.dumps({'type':'peer_status','connected':False}))
        async for _ in ws: pass
    except websockets.exceptions.ConnectionClosed:
        pass

async def main():
    async with serve(handler,'127.0.0.1',19876):
        print('READY',flush=True)
        await asyncio.Future()
asyncio.run(main())
