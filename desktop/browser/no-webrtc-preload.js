// Runs before any page script, in EVERY frame of the agent browser's pages (board C-422 B3). It only takes WebRTC away; it gives the page nothing.
// WebRTC can name a TURN server and reach it over TCP, which goes through the browser's proxy as a plain CONNECT: the proxy cannot tell a page from a page, so a public page
// could use it to reach a local address (verified: `turn:127.0.0.1:P?transport=tcp` made the proxy log `allow CONNECT 127.0.0.1:P`). The agent browser has no use for it.
const { webFrame } = require('electron');

const CLASSES = ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCSessionDescription', 'RTCIceCandidate', 'RTCRtpSender', 'RTCRtpReceiver', 'RTCRtpTransceiver'];

webFrame.executeJavaScript(`${JSON.stringify(CLASSES)}.forEach(function (k) { try { Object.defineProperty(window, k, { value: undefined, configurable: false, writable: false }); } catch (e) {} });`);
