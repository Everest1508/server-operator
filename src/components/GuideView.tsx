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
            title: 'Deploy commands',
            description: 'Save the commands a project needs, such as deploy, restart, backup and logs, and run them with one click.',
            howItWorks: 'Commands live in small text files in the project: ".server-operator/deploy.serop" and any other file ending in .serop. Each file is a group in the list. Everyone who works on the project gets the same commands, and they are kept in Git with the code. A command runs in the terminal next to the list. If something is already running, it goes to the background and keeps going when you leave the screen.',
            steps: [
              'Open Deploy and choose the project at the top of the list.',
              'Press + and choose "New deploy command". Answer what to install, migrate and restart, check the result and save.',
              'Press the play button next to a command to run it. The list shows what is running and how the last run ended.',
              'Press the three dots for more: pin it to the top, edit it, or schedule it for later.',
              'Commands that can delete data ask before they run.'
            ],
            tips: 'Each line is one command, and the next line only runs if the one before worked. Put a backup on the first line of anything that changes data.'
          },
          {
            id: 'history',
            title: 'Going back to an earlier version',
            description: 'When an update breaks something, put the project on the server back to an earlier commit.',
            howItWorks: 'The Git tab in Deploy lists the recent commits of the project on the server. Going back checks out that commit. Nothing is deleted, and Git refuses if it would overwrite changes that are not committed.',
            steps: [
              'Open Deploy, choose the project, and open the Git tab.',
              'Click a commit to see what changed in it, then "Go back to this version".',
              'Rebuild or restart the app with one of your commands, because it keeps running the old build until then.',
              'When the problem is fixed, press "Return to" your branch and deploy as usual.'
            ],
            tips: 'Going back changes the files, not the database. If the update also changed the database, restore a backup as well.'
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
