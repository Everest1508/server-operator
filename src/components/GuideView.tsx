import { Message } from './ui/view';

/** Offline how-to pages. The list of guides is in the Explorer. */
export function GuideView({ selectedGuideId }: { selectedGuideId: string }) {
  return (

        <div className="wb-page">
      {(() => {
        const guides = [
          {
            id: 'database',
            title: 'Database manager',
            description: 'Browse, edit and query PostgreSQL, MySQL, MariaDB, SQLite and Redis on any of your servers.',
            howItWorks: 'On a remote server the connection goes through SSH, so the database port can stay closed to the internet. A SQLite file is copied to this computer, and sent back each time you save. If the file changed on the server in the meantime, nothing is overwritten and you are told.',
            steps: [
              'Open Database. Containers running a database are listed; click one to connect. For anything else, fill in the form below the list.',
              'Click a table on the left to see its rows. Click a heading to sort, and use the filter button to narrow the rows down.',
              'To change a value, double-click it or select it and start typing. Changes are coloured and nothing is sent yet.',
              'Press Save, or Ctrl+S. All changes are saved together; if one fails, none is kept.',
              'Right-click a cell to copy, set NULL, filter by the value, or duplicate or delete the row.',
              'Use the Query tab for SQL. Ctrl+Enter runs everything, or only what you selected. Stop ends a slow query.',
              'Use the download button next to a database to save a backup. Import is in the menu beside it.',
            ],
            tips: 'A small arrow in a cell means the value belongs to another table. Click it to open that row.'
          },
          {
            id: 'pipeline',
            title: 'Git-based Deployment Pipeline',
            description: 'Trigger reliable, zero-downtime application updates directly from your repositories. Serop automates remote Git branch checkouts, dependency resolution (npm, pip, composer), database migrations, and service restarts with live terminal logging.',
            howItWorks: 'The deployment pipeline simplifies operations by executing automated build recipes over a secure, non-interactive SSH terminal stream. First, it verifies that the target directory is a valid repository by checking the Git tree. It then fetches active remote repository references, checks out your selected branch, and runs a hard reset ("git reset --hard origin/<branch>") to eliminate any untracked or locally modified file conflicts that could block the build. Next, it searches for a specialized ".server-operator" folder in the project root. If found, it automatically executes lifecycle scripts (such as "pre-deploy.sh" and "post-deploy.sh") to run package managers, transpile frontend bundles, and run database migrations. Finally, it signals your chosen process manager (PM2 or systemd) to perform a graceful reload of your services, ensuring continuous uptime.',
            steps: [
              'Select the "Deploy" tab on the left-hand Activity Bar (CloudUpload icon).',
              'Select your target project repository from the project path dropdown list. If your directory is not registered yet, click "Add Current Path as Project" or run "git init" via the remote terminal.',
              'Choose the git branch you want to pull, build, and publish.',
              'Choose your preferred process manager: select "PM2" (for Node.js processes) and specify the app name, or "systemd" (for Python, Go, Rust, or system services) and specify the system service name.',
              'Click the "Deploy Now" button. The app will immediately lock input controls to prevent concurrent builds, open a dedicated terminal stream, and run the pipeline.',
              'Monitor stdout and stderr streams in real-time as packages install, assets compile, and services restart. The output will flag green on success or red on failure.'
            ],
            tips: 'You can write advanced deployment scripts by creating a ".server-operator/post-deploy.sh" file in your repo. Remember to run "chmod +x .server-operator/*.sh" so the script has execution rights on your remote server!'
          },
          {
            id: 'history',
            title: 'Deployment History & SQLite Rollbacks',
            description: 'Maintain a robust, local SQLite audit ledger of all production build attempts. Inspect complete historical terminal logs, track deployment timings, and execute instant rollbacks to any previously successful commit with one click.',
            howItWorks: 'To ensure maximum reliability and transparency, Server Operator runs a local SQLite database ("alerts.db") inside your computer\'s Application Support directory. Every time a build is triggered, the system commits an audit entry containing the server configuration, branch, commit hash, timestamp, and triggered action. Throughout the build process, the entire console output is captured and saved as a text blob in SQLite upon completion, ensuring a permanent log history. If an update introduces a breaking change, clicking "Rollback" extracts the precise previous commit hash from this local database, connects via SSH to run "git checkout <commit_hash>", and re-runs the service manager reload sequence to immediately restore stability.',
            steps: [
              'Open the "Deploy" panel in the left-hand Activity Bar, and switch to the "History & Logs" sub-tab.',
              'Review the chronological list of all previous deployment sessions. You can filter by project or browse build statuses (green for success, red for errors).',
              'Click the "View Output Log" button on any build card to open the complete terminal output history saved from that run.',
              'To revert a regression, locate a healthy successful deployment in the log timeline, click the "Rollback" button, verify the commit details, and click "Revert Now".'
            ],
            tips: 'Because the history ledger is stored locally in a SQLite database, your build history is fully preserved even if you completely rebuild the remote server or switch SSH connection profiles.'
          },
          {
            id: 'updates',
            title: 'GitHub Auto-Update System',
            description: 'Keep your workspace up to date with zero effort. The auto-update system quietly performs semantic version checks on startup and displays non-intrusive floating toasts with markdown changelogs.',
            howItWorks: 'Upon application boot, Server Operator initiates a single, lightweight, asynchronous HTTP request to the official GitHub Releases API. It compares the remote latest tag version (e.g. "v1.2.0") against your local version tag using semver parsing. If a new release is available, the app injects a floating toast notification in the bottom right corner of the workspace. Clicking the "View Release Notes" button loads the complete markdown release notes and displays them inside the Settings Changelog tab. Clicking "Dismiss" saves a skip preference for that specific version tag in your browser\'s local storage, preventing further prompts for that release.',
            steps: [
              'Launch Server Operator. If an update is detected, a toast alert will slide in from the bottom-right corner.',
              'Click "View Release Notes" to read the new features, performance tweaks, and bug fixes directly in the Settings area.',
              'Click "Dismiss" to skip the notification. The alert will remain hidden until a brand new release is published to GitHub.',
              'To trigger a manual check at any time, open the menu bar and click Help → Check for Updates.'
            ],
            tips: 'The update check is completely non-intrusive. If you are offline or working in an air-gapped environment, the check fails silently without throwing error dialogues or using system memory.'
          }
        ];

        const active = guides.find((g) => g.id === selectedGuideId) || guides[0];
        return (
          <article className="max-w-[72ch] select-text space-y-3 p-4 text-[13px] leading-[1.6] text-text-secondary">
            <h2 className="text-[15px] font-semibold text-text-primary">{active.title}</h2>
            <p>{active.description}</p>
            <h3 className="pt-1 font-semibold text-text-primary">Steps</h3>
            <ol className="list-decimal space-y-1.5 pl-5 marker:text-text-muted">{active.steps.map((step) => <li key={step}>{step}</li>)}</ol>
            {active.tips && <Message tone="info">{active.tips}</Message>}
            <h3 className="pt-1 font-semibold text-text-primary">How it works</h3>
            <p>{active.howItWorks}</p>
          </article>
        );
      })()}
    </div>
  );
}
