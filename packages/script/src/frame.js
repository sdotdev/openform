// Runs in a frame without an origin. All it does is to start the worker, which gets the frame's policy: no network,
// no files of the app, and no other code. Text and files come from the page, because the frame can load nothing.
addEventListener(
  "message",
  ({ data, ports: [port] }) => {
    const worker = new Worker(URL.createObjectURL(new Blob([data], { type: "text/javascript" })));
    worker.onmessage = (event) => port.postMessage(event.data);
    worker.onerror = (event) => port.postMessage({ say: "ended", why: event.message });
    port.onmessage = (event) => worker.postMessage(event.data, event.data.files ? Object.values(event.data.files) : []);
  },
  { once: true },
);
parent.postMessage("ready", "*");
