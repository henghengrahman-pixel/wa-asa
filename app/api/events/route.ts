import { adminSession } from "../../../lib/auth";
import { db } from "../../../lib/db";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  if (!await adminSession()) return new Response(null,{status:401});
  let interval: ReturnType<typeof setInterval>;
  let closed = false;
  let running = false;
  const end = () => { closed = true; clearInterval(interval); };
  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      let last = "";
      let ticks = 0;
      function stop() { if (!closed) { end(); controller.close(); } }
      request.signal.addEventListener("abort",stop,{once:true});
      if (request.signal.aborted) { stop(); return; }
      async function push() {
        if (running || closed) return;
        running = true;
        try {
          if (ticks % 5 === 0 && !await adminSession()) { stop(); return; }
          const {rows:[row]} = await db.query("SELECT revision FROM updates");
          if (closed) return;
          if (last !== row.revision) {
            last = row.revision;
            controller.enqueue(encoder.encode("event: sync\ndata: " + last + "\n\n"));
          } else if (ticks % 5 === 0) controller.enqueue(encoder.encode(": keepalive\n\n"));
          if (++ticks >= 60) stop();
        } catch { stop(); }
        finally { running = false; }
      }
      interval = setInterval(push,1500);
      void push();
    },
    cancel: end
  });
  return new Response(stream,{headers:{"Content-Type":"text/event-stream","Cache-Control":"no-cache, no-transform","X-Accel-Buffering":"no"}});
}
