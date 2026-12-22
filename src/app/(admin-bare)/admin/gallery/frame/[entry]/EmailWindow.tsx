/**
 * An email in a mail client's window: the subject, who it is from, and the message itself in an iframe (its own document, as a mail
 * client shows it). Drawn for the gallery only, so the message is what the sender made and the window around it is plausible. The
 * `html` is held to the page's policy (an iframe `srcdoc` is), so the caller puts the request's style nonce on its `<style>` first
 * (`withStyleNonce`).
 */
export default function EmailWindow({ subject, from, html }: { subject: string; from: string; html: string }) {
  return (
    <div className="w-[720px] max-w-full overflow-hidden rounded-[10px] border border-slate-300 bg-white text-slate-800">
      <div className="border-b border-slate-200 bg-slate-50 px-[22px] py-4">
        <h2 className="mb-2 text-lg font-bold">{subject}</h2>
        <p className="my-0.5 text-[13px] text-slate-600">
          <b>From</b> {from}
        </p>
        <p className="my-0.5 text-[13px] text-slate-600">
          <b>To</b> you
        </p>
      </div>
      <iframe srcDoc={html} title="Email" className="block h-[70vh] min-h-[32rem] w-full border-0" />
    </div>
  );
}
