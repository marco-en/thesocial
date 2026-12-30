// The same delegate, reached from outside any web app.
//
// The in-browser probe showed that a delegate's secret store is scoped to the
// delegate key and not to the app: a second web contract carrying the same
// delegate bytes read the first one's values. A delegate can still defend
// itself, but only if `MessageOrigin::WebApp(id)` is attested by the node
// rather than claimed by the caller — freenet-core#5198 was exactly that bug,
// an `origin_contract` any HTTP client could mint, and the fix was to disable
// the handler that trusted it.
//
// So: connect to the node's WebSocket API directly, as a plain client with no
// web contract behind it, and ask the delegate who it thinks is calling. If the
// answer is an id of our choosing, an origin check defends nothing. If it is
// "none", or the node refuses the request, then the check is worth making and
// the exposure is limited to apps the node itself serves.
//
// Run by test/probe.mjs; also usable on its own against a node that already has
// the delegate registered.

import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { blake3 } from '../web/node_modules/@noble/hashes/blake3.js';
import bs58 from '../web/node_modules/bs58/src/esm/index.js';

const require = createRequire(import.meta.url);
const flatbuffers = require('../web/node_modules/flatbuffers');
const clientRequest = require('../web/node_modules/@freenetorg/freenet-stdlib/dist/src/client-request.js');
const common = require('../web/node_modules/@freenetorg/freenet-stdlib/dist/src/common.js');
const hostResponse = require('../web/node_modules/@freenetorg/freenet-stdlib/dist/src/host-response.js');

const OP_WHOAMI = 6;

/**
 * Ask the delegate, over a bare socket, what origin it is told.
 * Resolves to `{ connected, registered, origin, error }` — never throws, because
 * every failure mode here is itself a result worth reporting.
 */
export async function askFromOutside({ port, wasmPath, timeoutMs = 20_000 }) {
  const wasm = new Uint8Array(await readFile(wasmPath));
  const codeHash = blake3(wasm);
  const key = blake3(new Uint8Array([...codeHash, ...new Uint8Array()]));
  const out = { connected: false, registered: false, origin: null, error: null, delegateKey: bs58.encode(key) };

  const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/contract/command?encodingProtocol=flatbuffers`);
  ws.binaryType = 'arraybuffer';

  const send = (delegateRequest) => {
    const fbb = new flatbuffers.Builder(1024);
    const req = new clientRequest.ClientRequestT(clientRequest.ClientRequestType.DelegateRequest, delegateRequest);
    clientRequest.ClientRequest.finishClientRequestBuffer(fbb, req.pack(fbb));
    ws.send(fbb.asUint8Array());
  };

  const keyT = () => new clientRequest.DelegateKeyT(Array.from(key), Array.from(codeHash));

  const answer = new Promise((resolve) => {
    const finish = (patch) => {
      clearTimeout(timer);
      try {
        ws.close();
      } catch {}
      resolve({ ...out, ...patch });
    };
    const timer = setTimeout(() => finish({ error: 'no answer before the timeout' }), timeoutMs);

    ws.addEventListener('error', () => finish({ error: 'the socket errored' }));
    ws.addEventListener('close', (e) => finish({ error: `the node closed the socket (${e.code})` }));

    ws.addEventListener('open', () => {
      out.connected = true;
      // Authenticate exactly as the SDK does with no token: inside the
      // container the shell injects one, and out here there is none to inject.
      const authFbb = new flatbuffers.Builder(256);
      const auth = new clientRequest.ClientRequestT(clientRequest.ClientRequestType.Authenticate, new clientRequest.AuthenticateT(''));
      clientRequest.ClientRequest.finishClientRequestBuffer(authFbb, auth.pack(authFbb));
      ws.send(authFbb.asUint8Array());

      // Register the same delegate bytes: this is the whole premise — the wasm
      // is shipped inside the page, so anyone who can load the page has it.
      const code = new clientRequest.DelegateCodeT(Array.from(wasm), Array.from(codeHash));
      const delegate = new clientRequest.WasmDelegateV1T([], code, keyT());
      const container = new clientRequest.DelegateContainerT(clientRequest.DelegateType.WasmDelegateV1, delegate);
      send(new clientRequest.DelegateRequestT(
        clientRequest.DelegateRequestType.RegisterDelegate,
        new clientRequest.RegisterDelegateT(container, new Array(32).fill(0), new Array(24).fill(0)),
      ));
      out.registered = true;

      const payload = new Uint8Array(7);
      payload[0] = OP_WHOAMI;
      new DataView(payload.buffer).setUint32(1, 1, true);
      const app = new common.ApplicationMessageT(Array.from(payload), [], false);
      const inbound = new clientRequest.InboundDelegateMsgT(clientRequest.InboundDelegateMsgType.common_ApplicationMessage, app);
      send(new clientRequest.DelegateRequestT(
        clientRequest.DelegateRequestType.ApplicationMessages,
        new clientRequest.ApplicationMessagesT(keyT(), [], [inbound]),
      ));
    });

    ws.addEventListener('message', (event) => {
      const bytes = new Uint8Array(event.data);
      let parsed;
      try {
        parsed = hostResponse.HostResponse.getRootAsHostResponse(new flatbuffers.ByteBuffer(bytes)).unpack();
      } catch (e) {
        return; // not something this client understands; keep waiting
      }
      if (parsed.responseType === hostResponse.HostResponseType.Error) {
        return finish({ error: `the node refused it: ${parsed.response?.msg ?? 'no reason given'}` });
      }
      if (parsed.responseType !== hostResponse.HostResponseType.DelegateResponse) return;
      for (const value of parsed.response?.values ?? []) {
        if (value.inboundType !== 1) continue;
        const body = Uint8Array.from(value.inbound?.payload ?? []);
        if (body.length < 6) continue;
        const kind = ['none', 'web app', 'delegate', 'unknown'][body[5]] ?? 'unknown';
        return finish({ origin: { kind, id: body.length > 6 ? bs58.encode(body.subarray(6)) : null } });
      }
    });
  });

  return answer;
}
