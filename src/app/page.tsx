import Analyzer from "@/components/analyzer";
import ProfileManager from "@/components/profile-manager";
import WorkspaceTabs from "@/components/workspace-tabs";
import ThemeControl from "@/components/theme-control";
import { readArchitectureDiagrams } from "@/lib/architecture-source";

export default async function Home() {
  const diagrams = await readArchitectureDiagrams();
  return (
    <main>
      <header className="topbar">
        <a className="brand" href="/">RoleSignal<span>/</span></a>
        <div className="toplinks">
          <span className="mode"><i /> public evidence demo</span>
          <a href="https://github.com/tjfalcon/rolesignal">Source</a>
          <ThemeControl />
        </div>
      </header>

      <WorkspaceTabs diagrams={diagrams}>
        <section className="intro">
          <p className="eyebrow">Evidence-grounded job analysis</p>
          <h1>Know what you can prove.<br /><em>See what to build next.</em></h1>
          <p>
            RoleSignal turns a job description into a requirement-by-requirement evidence map.
            It cites every positive conclusion and keeps adjacent or missing experience honest.
          </p>
        </section>

        <Analyzer />
        <ProfileManager />
      </WorkspaceTabs>

      <footer>
        <p>Public evidence only. Job drafts and discussions stay in this browser for an eight-hour idle session.</p>
        <p>Built by <a href="https://github.com/tjfalcon">Thomas Falcon</a>.</p>
      </footer>
    </main>
  );
}
