export function Demo() {
  return (
    <>
      <p className="badge synthetic">SYNTHETIC FIXTURE</p>
      <h1 tabIndex={-1}>Controlled repair demo</h1>
      <p className="lede">
        Subject: <span className="mono">revival-sass-demo</span>, an original test project made for REVENANT and broken on purpose.
      </p>
      <section className="panel" aria-labelledby="what-title">
        <h2 id="what-title">What this is, and what it is not</h2>
        <ul>
          <li>It shows the full repair workflow on a project whose failure we created deliberately.</li>
          <li>It is <strong>not</strong> a real-world failure that REVENANT discovered.</li>
          <li>
            Our real candidate, <span className="mono">sass/node-sass-middleware</span>, passed unmodified on Node 24 in our isolated experiment, so it
            could not show a genuine break. That result is recorded in <span className="mono">docs/demo-feasibility.md</span>.
          </li>
        </ul>
      </section>
      <section className="panel unknowns" aria-labelledby="status-title">
        <h2 id="status-title">Status: not yet available</h2>
        <p>Nothing on this page runs yet. When it does, every step will be a real execution in an isolated, offline container:</p>
        <ol>
          <li>Run the project’s required checks and record the real failure.</li>
          <li>Show the diagnosis with links to the exact source lines that support it.</li>
          <li>Preview the minimal patch and its digest.</li>
          <li>Apply the patch to a clean copy, rerun the same checks on the same runtime, and show the receipt.</li>
        </ol>
      </section>
    </>
  );
}
