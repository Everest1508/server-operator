import { Bot, Users, Database, GitBranch, History, TerminalSquare, Sliders, Shield, Sparkles, Keyboard, Layers, ListOrdered, FolderTree, Send, ScrollText, Palette, Download } from 'lucide-react';
import React from 'react';

export interface ChangeEntry {
  type: 'feat' | 'fix' | 'improve' | 'core';
  text: string;
}

export interface ChangeGroup {
  label: string;
  icon: React.ComponentType<any>;
  color: string;
  items: ChangeEntry[];
}

export interface ChangelogVersion {
  version: string;
  codename: string;
  date: string;
  summary: string;
  groups: ChangeGroup[];
}

export const CHANGELOG: ChangelogVersion[] = [
  {
    version: '3.2.0',
    codename: 'Extra Hands',
    date: '2027-01-02',
    summary: "Claude can work on your servers through Serop, with your OK, and the terminal works for local projects on Windows.",
    groups: [
      {
        label: 'Claude',
        icon: Bot,
        color: '#d97757',
        items: [
          { type: 'feat', text: "Claude Code and Claude Desktop can use Serop. Switch it on in Settings, Claude, and choose the servers it may use." },
          { type: 'feat', text: "Claude can look at files, containers and logs by itself. Before it runs a command, changes something or queries a database, you see exactly what and decide." },
          { type: 'feat', text: "It is off at first, production servers are off until you choose them, and saved passwords and keys are never sent." },
        ],
      },
      {
        label: 'Windows',
        icon: TerminalSquare,
        color: '#60a5fa',
        items: [
          { type: 'fix', text: "The terminal works for local projects: you see what you type and Enter runs it." },
          { type: 'fix', text: "Project folders on a drive such as C: open at the right path and show their own name." },
        ],
      },
      {
        label: 'Database',
        icon: Database,
        color: '#34d399',
        items: [
          { type: 'improve', text: "The connect page has a search, a filter by type and a Connect button on each row. The form opens from New connection." },
          { type: 'fix', text: "Stopped containers are no longer listed as running, and apps and backup jobs are no longer taken for databases." },
        ],
      },
      {
        label: 'Servers',
        icon: Shield,
        color: '#f59e0b',
        items: [
          { type: 'fix', text: "Open ports shows every port, IPv6 included, with the program behind it and who can reach it." },
          { type: 'feat', text: "New from Template saves the result as a file on the server, and every field has a label." },
          { type: 'improve', text: "Web Server shows the NGINX buttons that fit its state, and cron jobs as a table." },
        ],
      },
      {
        label: 'Projects and settings',
        icon: Palette,
        color: '#a78bfa',
        items: [
          { type: 'improve', text: "The Projects panel shows one project at a time, with a list you can search." },
          { type: 'improve', text: "App and terminal themes are shown as small previews, and the editor settings are in Settings too." },
          { type: 'improve', text: "Connection problems are explained in plain words, with a Try again button in the file explorer." },
          { type: 'fix', text: "Ask AI is no longer cut off in a small window." },
        ],
      },
    ],
  },
  {
    version: '3.1.0',
    codename: 'One Click',
    date: '2027-01-02',
    summary: "Project commands in one list, an editor for every database column type, and Compose Logs that work.",
    groups: [
      {
        label: 'Deploy',
        icon: TerminalSquare,
        color: '#60a5fa',
        items: [
          { type: 'feat', text: "Every command of a project in one list: run it with one click, see what is running and how the last run ended, and stop it." },
          { type: 'feat', text: "Pin, edit, schedule or delete a command from its menu. New deploy commands are written for you from a few questions." },
          { type: 'feat', text: "Commands that can delete or overwrite data ask before they run." },
          { type: 'improve', text: "Git deploy is replaced by deploy commands. To undo an update, open Git, pick a commit and go back to that version." },
          { type: 'improve', text: "Server admin is now its own Web Server screen, and the config creators are under New from template in the file menus." },
          { type: 'fix', text: "One-line commands below a [Name] block in a .serop file are read correctly. Before, they were added to the command above." },
        ],
      },
      {
        label: 'Database',
        icon: Database,
        color: '#34d399',
        items: [
          { type: 'feat', text: "Each column type has its own editor: a calendar for dates, lists for booleans and enums, a clock for times, and a JSON editor with colours." },
          { type: 'feat', text: "A value that does not fit the column turns red with the reason, before you save." },
          { type: 'fix', text: "SQL suggestions open at the cursor, not far away from it." },
          { type: 'fix', text: "Long numbers inside JSON are no longer rounded, and Esc always cancels an edit." },
          { type: 'improve', text: "Tables are grouped by schema name when a PostgreSQL database has more than one." },
        ],
      },
      {
        label: 'Logs',
        icon: ScrollText,
        color: '#f59e0b',
        items: [
          { type: 'feat', text: "Compose Logs lists the compose projects on the server by itself. Click a service to follow its log." },
          { type: 'feat', text: "Find text, filter by level, pause, and save to a file. Errors and warnings are coloured and counted." },
          { type: 'fix', text: "Compose and container logs work for local folders. Before, they showed Docker's help text." },
          { type: 'fix', text: "A log stops running on the server when you leave it, and new lines no longer pull you down while you read older ones." },
        ],
      },
      {
        label: 'Look and feel',
        icon: Palette,
        color: '#a78bfa',
        items: [
          { type: 'improve', text: "The screens shown before you connect are a simple list of your servers, and the side panel matches it." },
          { type: 'fix', text: "A failed connection is reported once instead of in several places." },
        ],
      },
    ],
  },
  {
    version: '3.0.2',
    codename: 'Fast Backup',
    date: '2027-01-01',
    summary: "Database downloads are much faster and complete, with progress and a Cancel button.",
    groups: [
      {
        label: 'Database',
        icon: Database,
        color: '#34d399',
        items: [
          { type: 'fix', text: "Downloading a database is much faster. The server now makes and compresses the backup, instead of the app copying every row." },
          { type: 'fix', text: "PostgreSQL and MySQL backups now include views, functions and triggers. PostgreSQL backups also include every schema and the ID counters." },
          { type: 'feat', text: "Every database in the list has a download button, so you can save it without opening it. You see the size and speed, and can cancel." },
          { type: 'fix', text: "A backup is always made from the container you picked, and one that stops halfway is reported instead of saved." },
          { type: 'improve', text: "Emptying a database to run a .sql file checks the file first. On PostgreSQL, a failed import brings the old data back." },
        ],
      },
    ],
  },
  {
    version: '3.0.1',
    codename: 'True Drag',
    date: '2027-01-01',
    summary: 'A fix for the terminal tab list, which resized in the opposite direction to your mouse.',
    groups: [
      {
        label: 'Terminal',
        icon: TerminalSquare,
        color: '#4ade80',
        items: [
          { type: 'fix', text: 'Dragging the divider beside the terminal tab list now moves it the same way as your mouse.' },
          { type: 'fix', text: 'The divider stays under the pointer after you reach the narrowest or widest size.' },
        ],
      },
    ],
  },
  {
    version: '3.0.0',
    codename: 'Workbench',
    date: '2027-01-01',
    summary:
      "Serop is now a real desktop workbench: panels you can arrange, a new file explorer, a rebuilt database screen and a colourful terminal you can make your own.",
    groups: [
      {
        label: 'Workbench',
        icon: Layers,
        color: '#60a5fa',
        items: [
          { type: 'feat', text: "Drag, split, resize and hide panels, and save the layout as a workspace. Serop comes with workspaces for development, monitoring, databases and more." },
          { type: 'feat', text: "The command palette (Ctrl+Shift+P) runs any action, and every keyboard shortcut can be changed in Settings." },
          { type: 'feat', text: "The Inspector shows the details of what you select and lets you change them." },
          { type: 'improve', text: "Every screen now has the same compact look, in dark and light themes." },
        ],
      },
      {
        label: 'Files',
        icon: FolderTree,
        color: '#fbbf24',
        items: [
          { type: 'feat', text: "One explorer for local folders and servers, with search inside files, permissions, archives, and copying between servers." },
          { type: 'feat', text: "Deleted and replaced files go to a trash folder, so you can get them back." },
          { type: 'feat', text: "Open any file by its path, such as one in /etc, and save protected files as root in one step." },
          { type: 'fix', text: "Creating a file with a name that already exists no longer empties the old file." },
          { type: 'fix', text: "Fast typing in the editor no longer loses letters." },
        ],
      },
      {
        label: 'Database',
        icon: Database,
        color: '#34d399',
        items: [
          { type: 'feat', text: "Click a container to connect and a table to see its rows. Tables and queries open in tabs." },
          { type: 'feat', text: "Sort, filter and edit rows in the table. Changes are saved together, or not at all." },
          { type: 'feat', text: "SQL suggests table and column names, can be stopped, and asks before changing a whole table." },
          { type: 'fix', text: "Changes to a SQLite file on a server are now saved on that server. Before, they were lost when you disconnected." },
          { type: 'fix', text: "Edits can no longer reach the wrong table or change identical rows, and blank fields in a new row are no longer saved as empty text." },
        ],
      },
      {
        label: 'Terminal',
        icon: TerminalSquare,
        color: '#a78bfa',
        items: [
          { type: 'feat', text: "Commands are coloured while you type in bash and zsh, and the prompt shows the folder and git branch in colour." },
          { type: 'feat', text: "Choose from 12 colour themes or make your own, and set the font, size, cursor and prompt in Settings > Terminal." },
          { type: 'feat', text: "Ask AI in Deploy folds away to give the terminal the full width." },
          { type: 'fix', text: "Local terminals on Linux and macOS show a prompt and run full-screen tools, and closing one ends its shell." },
        ],
      },
    ],
  },
  {
    version: '2.20.1',
    codename: 'Stay Connected',
    date: '2026-12-31',
    summary:
      "The Deploy terminal stays connected when you switch between servers.",
    groups: [
      {
        label: 'Deploy',
        icon: TerminalSquare,
        color: '#fbbf24',
        items: [
          { type: 'fix', text: "The Deploy terminal no longer reconnects when you switch servers. Its output and running commands are still there when you switch back." },
          { type: 'fix', text: "The project you picked in Deploy is remembered for each server while its tab is open." },
          { type: 'fix', text: "Shortcuts and deploys run on the server you started them on, even if you switch right after clicking." },
        ],
      },
    ],
  },
  {
    version: '2.20.0',
    codename: 'Clear Deck',
    date: '2026-12-29',
    summary:
      "A new sign-in screen, a faster way to manage containers, and more room and easier reading on every screen.",
    groups: [
      {
        label: 'Sign-in',
        icon: Shield,
        color: '#38bdf8',
        items: [
          { type: 'feat', text: "The sign-in screen has a new look, says what guests can and cannot use, and can be dragged like any other window." },
          { type: 'feat', text: "While Serop waits for your browser you can cancel or open the sign-in page again, instead of waiting up to 5 minutes." },
          { type: 'improve', text: "If the CRM cannot be reached, Serop tells you before opening the browser." },
        ],
      },
      {
        label: 'Docker',
        icon: Layers,
        color: '#34d399',
        items: [
          { type: 'feat', text: "Containers are now a compact list with search, status filters and running containers first, so many more fit on screen." },
          { type: 'feat', text: "Select several containers to start, restart or stop them together." },
        ],
      },
      {
        label: 'Files',
        icon: FolderTree,
        color: '#fbbf24',
        items: [
          { type: 'improve', text: "The file tree shows icons by file type, open folders look open, long names get more room and arrow keys move through it." },
          { type: 'fix', text: "New File and New Folder at the top of a project in the Projects panel now show the name box." },
        ],
      },
      {
        label: 'Easier to use',
        icon: Sliders,
        color: '#a78bfa',
        items: [
          { type: 'improve', text: "The bottom panel starts closed as a slim bar, remembers whether you left it open, and stays out of screens that do not use it." },
          { type: 'improve', text: "Small text is larger, and grey text in the Default and Light themes is easier to read." },
          { type: 'improve', text: "The side bar groups its icons and fits small windows, and Disconnect no longer looks like signing out." },
          { type: 'fix', text: "Teams opens again. It was sending you to Servers." },
          { type: 'fix', text: "The deploy terminal no longer shows a line of setup code when it opens, and your own shell prompt hooks keep working." },
          { type: 'fix', text: "The \"Deploying\" label now also appears for commands started from Serop buttons." },
          { type: 'fix', text: "General notes no longer suggests storing server passwords, because notes are saved as plain text." },
        ],
      },
    ],
  },
  {
    version: '2.19.0',
    codename: 'Branch Out',
    date: '2026-12-23',
    summary:
      "See which branch every project is on, wherever you work with it, and get a warning before deploying the wrong one.",
    groups: [
      {
        label: 'Branches',
        icon: GitBranch,
        color: '#38bdf8',
        items: [
          { type: 'feat', text: "Branch names now show in the Deploy project list, the Deploy terminal header, the Files projects panel, the editor status bar and the Commands view." },
          { type: 'feat', text: "Branch names refresh on their own, so a checkout you type in the terminal shows up within about 15 seconds." },
          { type: 'improve', text: "When no branch is checked out, for example after a rollback, you see 'no branch' and the commit instead of HEAD." },
        ],
      },
      {
        label: 'Deploy',
        icon: Sliders,
        color: '#fbbf24',
        items: [
          { type: 'improve', text: "Git deploy now starts with the branch the server is on, instead of always main." },
          { type: 'feat', text: "Git deploy warns you when the branch you chose is not the one checked out, because deploying merges it in rather than switching." },
          { type: 'improve', text: "After a rollback, Git deploy asks you to type the branch before it will run." },
          { type: 'fix', text: "The deploy popup no longer says local changes on the server are discarded. They are kept, and the deploy stops if they conflict with the pull." },
        ],
      },
    ],
  },
  {
    version: '2.18.3',
    codename: 'Clear Pick',
    date: '2026-12-18',
    summary:
      "The selected project in the deploy sidebar gets a clearer highlight with a check mark.",
    groups: [
      {
        label: 'Fixes',
        icon: Sliders,
        color: '#fbbf24',
        items: [
          { type: 'fix', text: "The selected project in the deploy sidebar now has a rounded highlight with a check mark, easier to spot than the thin side bar." },
        ],
      },
    ],
  },
  {
    version: '2.18.2',
    codename: 'Smooth Scroll',
    date: '2026-12-17',
    summary:
      "Dropdown lists now scroll without closing.",
    groups: [
      {
        label: 'Fixes',
        icon: Sliders,
        color: '#fbbf24',
        items: [
          { type: 'fix', text: "Dropdowns (like the Serop recipe picker) no longer close when you scroll their list with the wheel or trackpad." },
        ],
      },
    ],
  },
  {
    version: '2.18.1',
    codename: 'Fine Detail',
    date: '2026-12-06',
    summary:
      "Every disk delete asks you to type confirm, and each Docker row can show its individual images, containers, volumes and cache.",
    groups: [
      {
        label: 'Disk',
        icon: Download,
        color: '#fbbf24',
        items: [
          { type: 'feat', text: "Deleting or pruning in the disk usage view now opens an Are you sure popup: type confirm, then click OK." },
          { type: 'feat', text: "A Details button on each Docker row lists the individual images, containers, volumes and build cache entries, biggest first." },
          { type: 'feat', text: "Images, stopped containers and unused volumes can be deleted one at a time from that list. Ones in use are locked." },
        ],
      },
    ],
  },
  {
    version: '2.18.0',
    codename: 'Spring Clean',
    date: '2026-12-06',
    summary:
      "Browse what is using your disk, folder by folder, and delete with a type-to-confirm safeguard.",
    groups: [
      {
        label: 'Disk',
        icon: Download,
        color: '#fbbf24',
        items: [
          { type: 'feat', text: "Browse files in the disk usage view: open folders, see the size of every file and folder as bars, and go up a level." },
          { type: 'feat', text: "Every delete in the disk usage view now asks you to type the name to confirm, like Vercel: the Delete button stays off until it matches." },
          { type: 'feat', text: "Docker prunes ask you to type delete, truncating all logs asks for truncate, and trimming the journal asks for trim." },
          { type: 'feat', text: "System folders and Docker storage are locked in the browser, so they cannot be deleted by accident." },
        ],
      },
    ],
  },
  {
    version: '2.17.1',
    codename: 'Quick Look',
    date: '2026-12-06',
    summary:
      "The Disk card on a server's Overview now opens the disk usage view.",
    groups: [
      {
        label: 'Overview',
        icon: Download,
        color: '#fbbf24',
        items: [
          { type: 'feat', text: "On a server's Overview, clicking the Disk card opens the same disk usage view." },
          { type: 'improve', text: "Closing the disk usage view refreshes the Health stats, so the Disk percentage shows the new number." },
        ],
      },
    ],
  },
  {
    version: '2.17.0',
    codename: 'Clean Sweep',
    date: '2026-12-06',
    summary:
      "See what is filling a server's disk, with graphs, and free space with one click.",
    groups: [
      {
        label: 'Disk',
        icon: Download,
        color: '#fbbf24',
        items: [
          { type: 'feat', text: "A new Disk usage button in Notes & Debug opens a view of the server's disk, with bars showing how full it is." },
          { type: 'feat', text: "Docker space is split into images, containers, volumes and build cache, with how much of each can be reclaimed." },
          { type: 'feat', text: "One-click clean buttons for Docker build cache, unused images and stopped containers. Each asks first and shows the exact command." },
          { type: 'feat', text: "The biggest container logs are listed by container name, and each can be emptied without stopping the container." },
          { type: 'feat', text: "The system journal can be trimmed to 200 MB, and the largest top-level folders are charted." },
          { type: 'feat', text: "Volumes have no clean button, so database data is not removed by accident." },
        ],
      },
    ],
  },
  {
    version: '2.16.6',
    codename: 'Separate Ways',
    date: '2026-12-03',
    summary:
      "Each server now has its own terminals, so switching between two servers no longer mixes them up.",
    groups: [
      {
        label: 'Terminal',
        icon: TerminalSquare,
        color: '#93c5fd',
        items: [
          { type: 'fix', text: "Switching to another server now shows only that server's terminal tabs, instead of the previous server's tabs." },
          { type: 'fix', text: "Terminals on the server you switched away from keep running in the background, with their output, and are back when you switch back." },
        ],
      },
    ],
  },
  {
    version: '2.16.5',
    codename: 'In Sight',
    date: '2026-11-30',
    summary:
      "Downloads now show their progress and where the file was saved, and a failed download no longer looks like a success.",
    groups: [
      {
        label: 'Files',
        icon: FolderTree,
        color: '#7dd3fc',
        items: [
          { type: 'feat', text: "A progress bar shows the percentage and MB downloaded while a file downloads from a server." },
          { type: 'feat', text: "When a download finishes, a Saved message shows where the file is. If it fails, the message shows why." },
          { type: 'fix', text: "A file the server could not read is now reported as an error instead of being saved as an empty file." },
          { type: 'improve', text: "Downloads are written straight to disk over SFTP, so large files use less memory and no longer make other server commands wait." },
          { type: 'fix', text: "A failed download no longer overwrites the file you chose to replace." },
        ],
      },
    ],
  },
  {
    version: '2.16.4',
    codename: 'Ask First',
    date: '2026-11-30',
    summary:
      "Download any file from the right-click menu, and database files now ask before connecting.",
    groups: [
      {
        label: 'Files',
        icon: FolderTree,
        color: '#7dd3fc',
        items: [
          { type: 'feat', text: "Right-click a file and choose Download to save it to your computer, including database files, without connecting to them." },
        ],
      },
      {
        label: 'Database',
        icon: Database,
        color: '#c4b5fd',
        items: [
          { type: 'improve', text: "Clicking a database file now asks before it connects." },
          { type: 'fix', text: "Selecting a server no longer searches it for database containers until you open the Database view." },
        ],
      },
    ],
  },
  {
    version: '2.16.3',
    codename: 'Steadfast',
    date: '2026-11-18',
    summary:
      "Deploys keep running when you switch tabs, with a small pill to show they are still going.",
    groups: [
      {
        label: 'Deploy',
        icon: Layers,
        color: '#c4b5fd',
        items: [
          { type: 'fix', text: "Switching to Team, Settings, Logs, API, Commands or Servers no longer closes the Deploy terminal, so a running deploy is no longer cancelled." },
          { type: 'feat', text: "A small Deploying pill appears in the corner while a background job or a terminal command is running, and takes you back to Deploy when clicked." },
        ],
      },
    ],
  },
  {
    version: '2.16.2',
    codename: 'Midnight',
    date: '2026-11-16',
    summary:
      "A tidier AI command box, a new Midnight theme, and two hard-to-read themes retired.",
    groups: [
      {
        label: 'Themes',
        icon: Palette,
        color: '#8b9cff',
        items: [
          { type: 'feat', text: "New Midnight theme: deep navy with a soft violet accent and solid, readable panels." },
          { type: 'improve', text: "Glassy and Ember are removed. If you had one selected, the app falls back to Default." },
        ],
      },
      {
        label: 'AI chat',
        icon: Sparkles,
        color: '#93c5fd',
        items: [
          { type: 'fix', text: "The Ask for a command box no longer shows a stray blue line across the input when it is focused." },
        ],
      },
    ],
  },
  {
    version: '2.16.1',
    codename: 'Glimmer',
    date: '2026-11-16',
    summary:
      "A slim glowing cursor, tidier Deploy and Docker screens, and clear error messages when the Groq key fails.",
    groups: [
      {
        label: 'Cursor',
        icon: TerminalSquare,
        color: '#93c5fd',
        items: [
          { type: 'improve', text: "The terminal and editor cursor is a slim 2px bar with a soft glow in your theme's accent colour that fades in and out." },
          { type: 'improve', text: "The terminal cursor turns into a hollow outline when the terminal is not focused." },
        ],
      },
      {
        label: 'Deploy',
        icon: Layers,
        color: '#c4b5fd',
        items: [
          { type: 'improve', text: "Compose projects are full-width rows with the name, path, service count, service buttons, refresh and delete lined up." },
          { type: 'improve', text: "The Deploy sidebar lists projects instead of pills, gives each section an icon and shows a clear empty state with a Create starter shortcuts button." },
          { type: 'improve', text: "Ask for a command keeps its title on one line. The Groq key and model sit behind a small settings button once a key is saved, and example prompts are a list." },
        ],
      },
      {
        label: 'AI chat',
        icon: Sparkles,
        color: '#fcd34d',
        items: [
          { type: 'fix', text: "Groq failures now say why: rejected key, blocked request, rate limit or no connection. Quotes and spaces around a pasted key are removed." },
          { type: 'fix', text: "If a model has been retired, the next model is tried. Longer answers no longer come back empty on reasoning models." },
        ],
      },
    ],
  },
  {
    version: '2.16.0',
    codename: 'Clearview',
    date: '2026-11-16',
    summary:
      "A clearer update panel with time left and what it is doing, a cleaner Settings page, and a simpler set of easy-to-read themes.",
    groups: [
      {
        label: 'Updates',
        icon: Download,
        color: '#93c5fd',
        items: [
          { type: 'improve', text: "The update panel shows what it is doing right now (contacting GitHub, downloading with MB done, installing), the time left, the download speed and the total time." },
          { type: 'improve', text: "Step icons for fetch, apply and reopen with a progress line between them, a pulsing ruler and a count-up percent." },
        ],
      },
      {
        label: 'Settings',
        icon: Sliders,
        color: '#c4b5fd',
        items: [
          { type: 'improve', text: "New Settings header with the version, an icon on the Check for updates button and underline tabs." },
          { type: 'improve', text: "Optional module boxes line up in the same grid. The two Deploy boxes were pushed to the right." },
        ],
      },
      {
        label: 'Themes',
        icon: Palette,
        color: '#fcd34d',
        items: [
          { type: 'improve', text: "New themes that are easier to read: Slate, Graphite, Ember and Paper, all with solid panels and strong text contrast." },
          { type: 'improve', text: "Removed Tokyo Night, Dracula, Nord, Gruvbox, Rosé Pine, Catppuccin, One Dark, Solarized, High Contrast and Monokai. Anyone using one of them is switched to Default." },
        ],
      },
    ],
  },
  {
    version: '2.15.1',
    codename: 'Caret',
    date: '2026-11-16',
    summary:
      "The terminal cursor is now a blinking bar instead of a solid block, and the editor cursor blinks clearly.",
    groups: [
      {
        label: 'Cursor',
        icon: TerminalSquare,
        color: '#93c5fd',
        items: [
          { type: 'improve', text: "Terminal cursor is now a blinking bar with a soft glow in your theme's accent colour, and turns into a hollow outline when the terminal is not focused. It used to be a solid block that covered the letter under it." },
          { type: 'improve', text: "Editor cursor is a glowing 3px bar that blinks clearly and glides between positions." },
        ],
      },
    ],
  },
  {
    version: '2.15.0',
    codename: 'Keyring',
    date: '2026-11-16',
    summary:
      "Servers with a passphrase-protected SSH key can now connect, there are six new themes, and Settings has a Check for updates button.",
    groups: [
      {
        label: 'Servers',
        icon: Shield,
        color: '#fca5a5',
        items: [
          { type: 'fix', text: "Fixed \"Encrypted private OpenSSH key detected, but no passphrase given\". Servers that sign in with a key now have an optional Key passphrase field." },
          { type: 'feat', text: "The passphrase is saved in the OS keychain and expires after 30 days. When it does, the connection tells you to edit the server and enter it again." },
        ],
      },
      {
        label: 'Themes',
        icon: Palette,
        color: '#c4b5fd',
        items: [
          { type: 'feat', text: "Six new themes: Catppuccin, One Dark, Solarized Dark, Solarized Light, High Contrast and Monokai. They use mostly solid panels so text is easy to read." },
        ],
      },
      {
        label: 'Settings',
        icon: Sliders,
        color: '#93c5fd',
        items: [
          { type: 'feat', text: "Check for updates button at the top of Settings. It shows Checking, then Up to date or Update available." },
        ],
      },
    ],
  },
  {
    version: '2.14.0',
    codename: 'Bastion',
    date: '2026-11-08',
    summary:
      "A new Security check finds databases open to the internet, missing or weak passwords, crypto miners, password SSH logins and a disabled firewall, with a fix for each.",
    groups: [
      {
        label: 'Security',
        icon: Shield,
        color: '#fca5a5',
        items: [
          { type: 'feat', text: "Security check, the first tab of Security & Firewall. One button scans the server, read-only, and lists each problem by severity with a fix you can copy." },
          { type: 'feat', text: "Flags database and admin-panel containers published to the internet, Redis with no password, weak database passwords in container settings, and databases on the host that accept connections from anywhere." },
          { type: 'feat', text: "Spots signs of a break-in: hidden files dropped in a container, crypto miners, programs running from temporary folders, and connections to mining pools." },
          { type: 'feat', text: "Checks SSH password logins and the firewall, and warns that ports published by Docker skip UFW." },
          { type: 'improve', text: "Some fixes run from the app after a confirm: block a public database port, stop a compromised container, or kill a miner. The last result is kept per server." },
        ],
      },
    ],
  },
  {
    version: '2.13.1',
    codename: 'Swatch',
    date: '2026-10-29',
    summary:
      'Servers can now have their own border colour, shown on the server card and as a bar in the sidebar.',
    groups: [
      {
        label: 'Servers',
        icon: Layers,
        color: '#fda4af',
        items: [
          { type: 'feat', text: 'Give any server its own border colour. Pick a preset or a custom one when you add or edit a server; it outlines the card and marks the server in the sidebar, the title bar and the tabs, and overrides the production red.' },
        ],
      },
    ],
  },
  {
    version: '2.13.0',
    codename: 'Gauge',
    date: '2026-10-29',
    summary:
      'The update box now opens in the middle of the window with a ruler that fills as it downloads, Windows updates install without the setup wizard, and four new themes are built in.',
    groups: [
      {
        label: 'Updates',
        icon: Sparkles,
        color: '#7dd3fc',
        items: [
          { type: 'improve', text: 'The update box opens centered, with a live percentage, megabytes downloaded, and a tick ruler that fills as the download runs. Hide it to a small tag that keeps counting.' },
          { type: 'improve', text: 'A failed download shows where it stopped and a Retry button, and network retries still show their status in the box.' },
          { type: 'improve', text: 'On Windows, updates now install silently and reopen Serop by themselves instead of showing the installer wizard.' },
        ],
      },
      {
        label: 'Themes',
        icon: Palette,
        color: '#c4b5fd',
        items: [
          { type: 'feat', text: 'Four new built-in themes: Dracula, Nord, Gruvbox and Rosé Pine. Pick them in Settings.' },
        ],
      },
    ],
  },
  {
    version: '2.12.2',
    codename: 'Tether',
    date: '2026-10-28',
    summary:
      'If the network drops while Serop is downloading an update, it now retries by itself and tells you what it is doing, instead of stopping and making you start again.',
    groups: [
      {
        label: 'Updates',
        icon: Sparkles,
        color: '#7dd3fc',
        items: [
          { type: 'improve', text: 'A dropped connection during an update download is retried automatically, up to five more times with a short pause, so you no longer have to press Update now again.' },
          { type: 'improve', text: 'The update box shows what is happening, such as Network error, retrying in 4s (2/5), and a clear message if the connection keeps dropping.' },
          { type: 'fix', text: 'Pressing Update now more than once no longer stacks up duplicate progress updates, and a second press while a download is running is ignored.' },
        ],
      },
    ],
  },
  {
    version: '2.12.1',
    codename: 'Beacon',
    date: '2026-10-28',
    summary:
      'Teams now has its own icon in the left bar and the page scrolls properly. Shared servers are gone, so you only see the projects you were given. Docker compose commands with -f now run in a project when the file is inside the project folder.',
    groups: [
      {
        label: 'Teams',
        icon: Users,
        color: '#7dd3fc',
        items: [
          { type: 'feat', text: 'Teams has its own icon in the left bar, with a count of pending invitations, instead of hiding in the profile menu.' },
          { type: 'improve', text: 'Shared servers are removed. Teams now shows your teams, invitations and the projects you can open.' },
          { type: 'fix', text: 'The Teams page scrolls again and no longer shows the screen behind it.' },
        ],
      },
      {
        label: 'Commands',
        icon: TerminalSquare,
        color: '#86efac',
        items: [
          { type: 'improve', text: 'docker compose commands with -f now run in a project, with or without sudo, as long as the compose file is inside the project folder. Files outside it, and -p, stay locked.' },
        ],
      },
    ],
  },
  {
    version: '2.12.0',
    codename: 'Lantern',
    date: '2026-10-28',
    summary:
      'Projects now have their own icon in the left bar. Open a project and you get its Docker containers, its files and its saved commands, kept inside the project folder, with only safe commands allowed to run.',
    groups: [
      {
        label: 'Projects',
        icon: FolderTree,
        color: '#7dd3fc',
        items: [
          { type: 'feat', text: 'A Projects icon in the left bar lists your projects and shared servers with their folders. Click one to open it.' },
          { type: 'feat', text: 'Opened projects get a Files view that stays inside the project folder. Paths outside it are refused.' },
          { type: 'improve', text: 'The Docker side list shows the project name and folder and only that project\'s containers. Server addresses are no longer shown for projects.' },
        ],
      },
      {
        label: 'Commands',
        icon: TerminalSquare,
        color: '#86efac',
        items: [
          { type: 'feat', text: 'A new Commands view runs the shortcuts in the project\'s .server-operator folder and streams their output, with a Stop button.' },
          { type: 'core', text: 'Only safe commands run in a project: looking at files and logs, git pull, and docker compose up, down and restart, with sudo allowed before git and docker. Everything else shows as Locked with the reason.' },
        ],
      },
      {
        label: 'Fixes',
        icon: Shield,
        color: '#fca5a5',
        items: [
          { type: 'fix', text: 'Docker services now load for a project, so the project\'s compose services are no longer empty.' },
          { type: 'fix', text: 'Sign-in and team loading no longer fail with Failed to fetch against the hosted CRM.' },
        ],
      },
    ],
  },
  {
    version: '2.11.1',
    codename: 'Relay',
    date: '2026-10-23',
    summary:
      'Serop can now update itself. When a new version is out you get a box with Update now or Later, and Update now downloads and installs it, so there is no more going to GitHub to download. Mac downloads are now signed and notarized by Apple, so macOS no longer says the app is damaged.',
    groups: [
      {
        label: 'Updates',
        icon: Sparkles,
        color: '#7dd3fc',
        items: [
          { type: 'feat', text: 'Update from inside the app: when a new version is out, a box asks Update now or Later. Update now downloads it with a progress bar and restarts Serop in the new version. It works from 2.11.0 onward; older versions need one last manual download.' },
          { type: 'feat', text: 'Choose Later and a small "Update available" button stays in the top corner. Click it whenever you are ready.' },
          { type: 'improve', text: 'The update box shows what changed. Release notes now list the real changes, not just a commit number.' },
        ],
      },
      {
        label: 'Mac',
        icon: Shield,
        color: '#86efac',
        items: [
          { type: 'fix', text: 'Mac downloads are signed and notarized by Apple, so macOS opens Serop with a double-click and no "app is damaged" warning.' },
        ],
      },
    ],
  },
  {
    version: '2.10.0',
    codename: 'Chronicle',
    date: '2026-10-23',
    summary:
      'The API Tester now imports Postman collections and environments, runs their scripts and tests, and can run a whole collection in order. A new Logs tab tails containers, services and log files in one colour-coded stream, and you can click an ID to follow a request across all of them.',
    groups: [
      {
        label: 'API Tester',
        icon: Send,
        color: '#7dd3fc',
        items: [
          { type: 'feat', text: 'Import from Postman: paste a collection or environment JSON, or choose the files (several at once, or drop them on the list). Folders, inherited login and collection variables come across.' },
          { type: 'feat', text: 'Variables: pick an environment next to Send and use {{name}} in the URL, params, headers, body and login. A line under the URL shows the final address and warns about any variable that has no value. {{$timestamp}}, {{$guid}} and {{$randomInt}} work too.' },
          { type: 'feat', text: 'Postman scripts and tests run: pm.test, pm.expect, pm.response.json(), pm.environment.set and pm.collectionVariables.set. Results show in new Tests and Console tabs. Scripts run in a sandbox, so a collection cannot reach your servers or files.' },
          { type: 'feat', text: 'Run a whole collection or folder with the play button. Requests go in order, variables such as a login token pass to the next one, and you see pass or fail, status and time for each, with a Stop button.' },
          { type: 'feat', text: 'Make your own collections, add the open request to one, rename them, and export a collection or an environment as a Postman file. Deleting a collection, request or environment now asks first.' },
          { type: 'feat', text: 'Copy as curl: one button copies the request as a curl command with the variables filled in.' },
        ],
      },
      {
        label: 'Logs',
        icon: ScrollText,
        color: '#fbbf24',
        items: [
          { type: 'feat', text: 'New Logs tab. Tick containers, running services and log files such as nginx, or add any file path, and their lines stream into one view with a coloured label per source. It only reads: it never changes anything on the server.' },
          { type: 'feat', text: 'Colour and highlighting: errors in red, warnings in amber, debug dimmed. HTTP status codes get badges (5xx red, 4xx amber, 2xx green), timestamps are dimmed and your search words are highlighted.' },
          { type: 'feat', text: 'Search with an optional regex, hide noisy lines such as health checks, switch levels and sources on or off, pause, clear, and save what you see to a file.' },
          { type: 'feat', text: 'Click any request ID, order ID, UUID or IP address to follow it across every source at once.' },
          { type: 'improve', text: 'Stack traces fold under the line that started them, so one error is one row. Click the arrow to open it.' },
        ],
      },
    ],
  },
  {
    version: '2.9.0',
    codename: 'Courier',
    date: '2026-10-19',
    summary:
      'A new API Tester tab works like Postman: send a request to any URL, public or on your own computer, and read the response. Paste a curl command to fill it in, and let Serop find the web apps running on your server.',
    groups: [
      {
        label: 'API Tester',
        icon: Send,
        color: '#7dd3fc',
        items: [
          { type: 'feat', text: 'New API Tester tab. Pick GET, POST, PUT, PATCH, DELETE and more, type a URL (public, or localhost for an app on your computer) and see the status, time, size and a formatted response.' },
          { type: 'feat', text: 'Paste a curl command into the URL box and Serop fills in the method, URL, headers, body and login for you. Chrome\'s Copy as cURL works too.' },
          { type: 'feat', text: 'Add query params, headers, a JSON or text body, and a token or username and password. Save requests to the list on the left to run them again.' },
          { type: 'feat', text: 'Find APIs on your server: one button lists the web apps running on the connected server, named by Docker container or program and marked Public or Private. Click one to fill in its URL. Databases, mail and SSH ports are skipped.' },
          { type: 'improve', text: 'Errors are in plain words, such as nothing listening on that port or host not found. For a self-signed HTTPS certificate you can choose Allow untrusted certificate.' },
        ],
      },
    ],
  },
  {
    version: '2.8.0',
    codename: 'Countdown',
    date: '2026-10-15',
    summary:
      'Scheduled commands now show a live toast: a countdown to the start, then the job\'s output as it runs, then the result with its exit code. You can cancel a schedule before it starts or stop a running job. Multi-line shortcuts now schedule correctly, and the date and time picker is easier to use.',
    groups: [
      {
        label: 'Scheduled commands',
        icon: History,
        color: '#f0abfc',
        items: [
          { type: 'fix', text: 'Shortcuts with several lines, or with quotes or a % sign, broke the schedule, and Serop still said Scheduled. They now schedule correctly, and an install that fails shows its error.' },
          { type: 'feat', text: 'A toast counts down to the start of a scheduled command, then shows its output as it runs (refreshed every 2 seconds) and ends with finished or failed and the exit code.' },
          { type: 'feat', text: 'Stop a running scheduled command from the toast or the sidebar, or cancel a schedule from the toast before it starts.' },
          { type: 'feat', text: 'Started, finished and failed notifications arrive as a toast, a bell entry and a system notification, from whichever screen you are on. If a job is still waiting in cron two minutes after its time, you are told to check that cron is running.' },
          { type: 'fix', text: 'Cron fires on the server\'s clock, so on a server in another timezone a job ran hours late. The server now converts the time you picked, and times show in 12-hour form.' },
          { type: 'improve', text: 'The date and time picker has a solid background and typed hour and minute boxes with an AM/PM switch, so any minute can be chosen.' },
        ],
      },
    ],
  },
  {
    version: '2.7.2',
    codename: 'Clockwork',
    date: '2026-10-15',
    summary:
      'Scheduled commands now fire at the time you picked even when the server is in another timezone, and Serop shows the real error when the job could not be installed.',
    groups: [
      {
        label: 'Scheduled commands',
        icon: History,
        color: '#f0abfc',
        items: [
          { type: 'fix', text: 'Cron runs on the server\'s clock, so on a server in UTC a time picked in your timezone fired hours late. The server now converts the exact moment you picked into its own time. Cancel and schedule existing jobs again to get the fix.' },
          { type: 'fix', text: 'A failed crontab install still showed Scheduled. It now shows the error, for example when crontab is missing on the server.' },
        ],
      },
    ],
  },
  {
    version: '2.7.1',
    codename: 'Right on Time',
    date: '2026-10-15',
    summary:
      'Scheduled commands now really run: they start in your project folder with a full PATH, and the date and time picker matches the app theme. A single deploy shortcut runs in the deploy terminal.',
    groups: [
      {
        label: 'Scheduled commands',
        icon: History,
        color: '#f0abfc',
        items: [
          { type: 'fix', text: 'Scheduled commands ran from the home folder with a bare PATH, so project commands such as docker compose or ./deploy.sh failed without any message. They now start in your project folder with the usual tool folders on PATH, and a % in a command no longer cuts it short. Schedule existing jobs again to get the fix.' },
          { type: 'feat', text: 'A built-in date and time picker replaces the white browser one, with a calendar, hour and minute buttons and AM/PM, in the app theme.' },
        ],
      },
      {
        label: 'Deploy',
        icon: GitBranch,
        color: '#4ec9b0',
        items: [
          { type: 'improve', text: 'Running a single shortcut now shows in the deploy terminal. The deploy panel in the corner only appears when runs overlap.' },
        ],
      },
    ],
  },
  {
    version: '2.7.0',
    codename: 'Full Spectrum',
    date: '2026-10-14',
    summary:
      'Terminals come in full colour and gain search, clickable links and split view. Jump to any file with Cmd/Ctrl+P, drag files onto the file tree to upload them, and preview images and PDFs. A new Git tab shows what is on the server, the database editor keeps your query history, and a notification centre keeps deploy results.',
    groups: [
      {
        label: 'Terminal',
        icon: TerminalSquare,
        color: '#4ec9b0',
        items: [
          { type: 'fix', text: 'Terminals on servers had no colours, because Serop opened them as a plain vt100 terminal. They now open as a full 256-colour terminal, with a colour palette that follows your theme.' },
          { type: 'feat', text: 'When the server\'s prompt has no colours of its own, the session gets a coloured prompt and coloured ls and grep. Custom prompts such as Ubuntu\'s, oh-my-zsh or starship are left alone, and nothing on the server is changed.' },
          { type: 'fix', text: 'Resizing the terminal panel never reached the server, so long lines and full-screen tools wrapped at 80 columns. The server now always knows the real size.' },
          { type: 'feat', text: 'Search the terminal with Cmd/Ctrl+F, with a match count, next and previous, and a match-case toggle.' },
          { type: 'feat', text: 'Links in terminal output open in your browser. Icons from tools like eza and lsd show when a Nerd Font is installed.' },
          { type: 'feat', text: 'Split view shows two terminals side by side. Rename a terminal tab by double-clicking it or pressing F2.' },
        ],
      },
      {
        label: 'Files',
        icon: FolderTree,
        color: '#fbbf24',
        items: [
          { type: 'feat', text: 'Go to any file on the server with Cmd/Ctrl+P (File, Go to File). It matches as you type, skips folders like node_modules, and lists recent files.' },
          { type: 'feat', text: 'Drag files from Finder or Explorer onto the file tree to upload them into that folder. On a production server you confirm with its name first.' },
          { type: 'feat', text: 'Images and PDFs open as a preview. A path bar above the editor shows where the file is, reveals its folders in the tree and copies the full path.' },
          { type: 'fix', text: 'Binary files opened as base64 text, and saving them would have overwritten the real file. They now show a preview or a download button and cannot be saved as text.' },
        ],
      },
      {
        label: 'Git',
        icon: GitBranch,
        color: '#34d399',
        items: [
          { type: 'feat', text: 'A Git tab in Deploy shows the server\'s branch, how far it is ahead of or behind upstream, uncommitted changes with their diffs, and recent commits with their patches.' },
          { type: 'feat', text: 'Fetch, pull (fast-forward only), stash all changes, or discard the changes to one file. Risky actions ask first, and production servers ask for their name.' },
        ],
      },
      {
        label: 'Database',
        icon: Database,
        color: '#93c5fd',
        items: [
          { type: 'feat', text: 'Select part of the SQL to run only that part, and run with Cmd/Ctrl+Enter.' },
          { type: 'feat', text: 'Every query you run is kept in History for that server and database, with row counts, timings and failures. Save queries you use often by name.' },
        ],
      },
      {
        label: 'Notifications',
        icon: Sparkles,
        color: '#f0abfc',
        items: [
          { type: 'feat', text: 'A bell in the title bar keeps finished, failed and cancelled deploys and connection problems, even after a restart. Click a deploy to open its output again.' },
        ],
      },
    ],
  },
  {
    version: '2.6.0',
    codename: 'Red Ink',
    date: '2026-10-13',
    summary:
      'Mark your production servers so they show in red and ask you to type their name before anything risky runs. Deploys now really run in the background, with a live panel that follows them on every screen and a system notification when they finish. The editor keeps each file\'s undo history, highlights server files and gains a status bar, and copy and paste work on Mac again. The server sidebar is reworked too.',
    groups: [
      {
        label: 'Production mode',
        icon: Shield,
        color: '#f87171',
        items: [
          { type: 'feat', text: 'Mark any server as production from its settings, or with the shield button on its row in the sidebar. You turn it on and off yourself, and turning it off asks you to type the server name.' },
          { type: 'feat', text: 'On a production server, risky actions ask you to type its name before they run: deploy, rollback, Docker kill and remove, firewall changes, database wipe and import, deleting rows and files, stopping nginx, and removing the server.' },
          { type: 'improve', text: 'Production servers are marked in red: a line under the title bar with a Production badge, red server tabs, and red cards on the Servers page and in the deploy panel.' },
        ],
      },
      {
        label: 'Live deploys',
        icon: GitBranch,
        color: '#34d399',
        items: [
          { type: 'fix', text: 'Deploys started from a .serop shortcut still stopped when you switched servers, because the background part of 2.5.1 was not finished. They now run in the background and keep going whatever screen or server you are on.' },
          { type: 'feat', text: 'A deploy panel in the bottom-right corner shows every running deploy with its server, a timer and live output, on every screen. Expand it to read the last 300 lines, or cancel a shortcut deploy.' },
          { type: 'feat', text: 'The Git deploy shows in the panel too, so its output is no longer lost when the terminal closes.' },
          { type: 'feat', text: 'When a deploy ends while Serop is in the background, you get a system notification. Click it to open that deploy\'s output.' },
          { type: 'fix', text: 'A long deploy no longer loses its SSH connection to the 5-minute idle timeout.' },
        ],
      },
      {
        label: 'Editor',
        icon: Keyboard,
        color: '#fbbf24',
        items: [
          { type: 'fix', text: 'Switching tabs reset the editor, so undo history, the cursor and the scroll position were lost. Each file now keeps them, and undo still works after you leave the Files view and come back.' },
          { type: 'feat', text: 'Highlighting for the files you edit on servers: nginx configs (including sites-available files with no extension), .env files, systemd units, INI and TOML, Dockerfiles, shell dotfiles and many more languages.' },
          { type: 'feat', text: 'Log files are highlighted too: timestamps, errors, warnings and IP addresses each get their own colour.' },
          { type: 'improve', text: 'The editor uses your Serop theme\'s colours, including custom themes, instead of a fixed dark or light theme.' },
          { type: 'feat', text: 'A status bar under the editor shows the line and column, indentation, line endings and language, with word wrap and minimap toggles. Change any of them from there.' },
          { type: 'feat', text: 'Shell scripts, .env files and similar files with Windows (CRLF) line endings get a warning, because they can break on a Linux server, and a one-click Convert to LF.' },
          { type: 'fix', text: 'On macOS, paste did not work anywhere, and copy, cut, undo and select all were unreliable in the editor and the terminal. They now work in the editor, the terminal and text fields, from the keyboard and from the Edit menu.' },
        ],
      },
      {
        label: 'Server sidebar',
        icon: Layers,
        color: '#93c5fd',
        items: [
          { type: 'improve', text: 'Production servers are grouped at the top. Each server shows its connection type, whether it is open in a tab, and a Deploying indicator while a deploy runs on it.' },
          { type: 'improve', text: 'A search box appears once you have more than five servers, and the row buttons can be reached with the keyboard.' },
          { type: 'fix', text: 'Removing a server from the sidebar deleted it straight away. It now asks first.' },
        ],
      },
    ],
  },
  {
    version: '2.5.1',
    codename: 'Background deploys',
    date: '2026-10-13',
    summary:
      'Deploys and .serop shortcuts now run in the background, so they keep going when you switch screens. A new Background jobs list and pop-up notices show what is running and how it ended.',
    groups: [
      {
        label: 'Background deploys',
        icon: GitBranch,
        color: '#34d399',
        items: [
          { type: 'fix', text: 'Deploys started from a .serop shortcut now run as background jobs instead of inside the terminal, so navigating to another screen no longer stops them.' },
          { type: 'improve', text: 'If a background job cannot start, Serop falls back to running the command in the terminal.' },
        ],
      },
      {
        label: 'Background jobs',
        icon: ListOrdered,
        color: '#93c5fd',
        items: [
          { type: 'feat', text: 'The Deploy view lists your background jobs, refreshes them automatically, and lets you cancel a running job.' },
          { type: 'feat', text: 'Open the log of any job to read its output, loading more as it grows.' },
        ],
      },
      {
        label: 'Notifications',
        icon: Sparkles,
        color: '#f0abfc',
        items: [
          { type: 'feat', text: 'Pop-up notices appear anywhere in the app when a background deploy starts, finishes, fails or is cancelled.' },
          { type: 'improve', text: 'Finished and failed notices have a button that opens the job log.' },
        ],
      },
    ],
  },
  {
    version: '2.5.0',
    codename: 'Fresh Coat',
    date: '2026-10-09',
    summary:
      'A clean-up of how Serop looks and reads, plus fixes for Docker and Logs on local folder projects. You can now choose which Groq model powers the AI helpers, and the riskiest database buttons ask before they run.',
    groups: [
      {
        label: 'Docker and Logs',
        icon: TerminalSquare,
        color: '#4ec9b0',
        items: [
          { type: 'fix', text: 'The Actions menu on containers and services opened but stayed invisible. It now appears where you click, and so do the other drop-down menus that share it.' },
          { type: 'fix', text: 'A folder you add as a project now shows up in Docker and Logs. Serop checks the folder for a compose file and adds it for you. The Logs panel also has a Use project folder button.' },
          { type: 'improve', text: 'Containers and services are rows with Start, Stop, Restart and Logs on the row itself. Pause, Kill, Remove and the shell and database clients are in the more-actions menu.' },
          { type: 'improve', text: 'Kill, Remove and Restart all now ask you to confirm. Log views have a filter box and a Copy button, and the Logs panel can clear a tab.' },
          { type: 'improve', text: 'The Docker sidebar lists the containers on your server with a running, paused or stopped dot. Docker and Deploy no longer repeat your server list once you are connected.' },
        ],
      },
      {
        label: 'Look and feel',
        icon: Layers,
        color: '#93c5fd',
        items: [
          { type: 'improve', text: 'The app uses a clean system font for menus and labels. Code, paths, logs and the terminal stay monospace. Keyboard focus is clearly visible, scrollbars are softer, and animations calm down if your system asks for reduced motion.' },
          { type: 'improve', text: 'Title bar menus open on hover once one is open, close with Escape, and show the right shortcuts for your system. Menus and drawers are solid instead of see-through. The About box shows the real version.' },
          { type: 'improve', text: 'Server tabs show the connection type. The sidebar shows each server host or folder, and a green dot for the one you are connected to. The Overview page shows memory and disk as cards and explains why local projects have no stats.' },
          { type: 'improve', text: 'Small all-caps labels, tiny text and pulsing badges were replaced across the app with readable, sentence-case wording. Empty states now say what to do next.' },
          { type: 'improve', text: 'Settings lists the always-on core modules as a quiet list instead of eight greyed-out switches. Section titles are plain text, long theme names wrap instead of being cut off, and a custom theme\'s Edit and Remove buttons can be reached with the keyboard.' },
          { type: 'improve', text: 'Confirmations and notices are now Serop dialogs instead of the plain system pop-ups. They match your theme, put the safe choice (Cancel) in focus for risky actions, close with Escape, and name the action on the button, like Delete or Turn off.' },
          { type: 'feat', text: 'The Files sidebar has a new look when you are not connected: a terminal that cannot find your files, and a joke.' },
        ],
      },
      {
        label: 'Files and editor',
        icon: Keyboard,
        color: '#fbbf24',
        items: [
          { type: 'feat', text: 'Press Cmd or Ctrl + S to save the open file.' },
          { type: 'improve', text: 'Tabs show a dot when a file has unsaved changes. The file open in the editor is highlighted in the file tree. The toolbar no longer repeats the File menu, and the minimap is off.' },
        ],
      },
      {
        label: 'Deploy',
        icon: GitBranch,
        color: '#34d399',
        items: [
          { type: 'fix', text: 'Deploy and Rollback now ask you to confirm. Deploy resets the server folder to the remote branch, and Rollback checks out an older commit. Stopping, disabling or restarting nginx in Server admin asks too.' },
          { type: 'improve', text: 'Tabs are Terminal, Git deploy, Config creators and Server admin. The Git deploy form uses plain wording, the Deploy button matches the rest of the app, and Deploy history shows Succeeded or Failed with a Show output button.' },
          { type: 'improve', text: 'The AI chat asks for your Groq key once and then shows Groq key saved with a Change link. Its empty state offers example prompts you can click. The suggested command button now says Run in terminal.' },
        ],
      },
      {
        label: 'Firewall',
        icon: Shield,
        color: '#fb923c',
        items: [
          { type: 'fix', text: 'Turning the firewall on without an Allow rule for SSH could lock you out of the server. Serop now warns first. Deleting the SSH rule, blocking port 22, or turning the firewall off also asks you to confirm, and presets list the rules they will add.' },
          { type: 'fix', text: 'Deleting a firewall rule uses its number in UFW. Serop now checks that the number still points at the rule you clicked before deleting, and asks you to refresh if the list changed.' },
          { type: 'improve', text: 'Ports, source addresses and subnets are checked before they are used in a command on the server. The tabs are Open ports, Firewall rules, Presets and Port scanner, with plain wording and no all-caps labels.' },
        ],
      },
      {
        label: 'AI helpers',
        icon: Sparkles,
        color: '#f0abfc',
        items: [
          { type: 'feat', text: 'Choose the Groq model for Deploy chat and Config Creators from a drop-down next to your API key. Serop remembers your choice and loads the models available to your key. Deploy chat still falls back to other models if you hit a rate limit.' },
        ],
      },
      {
        label: 'Database safety',
        icon: Shield,
        color: '#f87171',
        items: [
          { type: 'fix', text: 'Import Full SQL deletes everything in the database before importing, with no warning. It is now called Wipe and import, and asks you to confirm. Restoring a Cloudinary backup also asks first.' },
          { type: 'improve', text: 'Connection buttons and messages use plain words, such as Connect, Disconnect and Connected via local port. Input fields show a focus outline for keyboard users.' },
        ],
      },
    ],
  },
  {
    version: '2.4.0',
    codename: 'Open Canvas',
    date: '2026-10-06',
    summary:
      'A redesign of Settings and the Servers page, plus a theme editor so you can build your own look inside Serop. Screens that need a server now explain themselves and let you connect right there.',
    groups: [
      {
        label: 'Theme Editor',
        icon: Sliders,
        color: '#c084fc',
        items: [
          { type: 'feat', text: 'Create theme in Settings opens a drawer with colour pickers for 14 colours. The whole app recolours live as you edit. Save it, edit it later, or export it as a JSON file.' },
          { type: 'improve', text: 'Settings is reorganised into Appearance, General and Feature Modules. Themes are shown as cards with a live preview, and the modules header stays visible while you scroll.' },
          { type: 'fix', text: 'Window opacity now works on Linux. It fades the background layer only, so text stays sharp. Background blur now applies to Tokyo Night and custom themes, not only Glassy.' },
        ],
      },
      {
        label: 'Servers',
        icon: Layers,
        color: '#93c5fd',
        items: [
          { type: 'improve', text: 'Servers are now cards with a Connect button instead of a table, and the page uses the full window width.' },
          { type: 'improve', text: 'Adding and editing share one drawer with connection-type cards, fields that match the type, and clear messages under any field that needs fixing. Edits are saved only when you press Save changes.' },
          { type: 'improve', text: 'Files, Docker, Database, Firewall, Deploy and Notes each show what they do and a list of servers to connect to when you are not connected. The Deploy panel no longer shows tools that need a server.' },
          { type: 'fix', text: 'The button that opens General Notes in the editor now works, including with no server connected.' },
        ],
      },
    ],
  },
  {
    version: '2.3.0',
    codename: 'Iron Palette',
    date: '2026-10-04',
    summary:
      'Tightens security and adds custom themes. Serop now checks SSH server fingerprints, encrypts saved passwords with your system keychain, and keeps secrets out of its log file. Themes can be loaded from JSON files, including files shipped by an installer.',
    groups: [
      {
        label: 'Security',
        icon: Shield,
        color: '#f87171',
        items: [
          { type: 'feat', text: 'SSH host key check. The first time you connect to a server, Serop shows its fingerprint and asks you to trust it. Later connections are silent if it matches.' },
          { type: 'feat', text: 'If a server fingerprint changes, Serop stops and shows the old and new fingerprints before you decide. Fingerprints are saved in known_hosts.json in the app data folder.' },
          { type: 'feat', text: 'Saved server passwords and the Cloudinary secret are encrypted with the system keychain (Keychain, Credential Manager, or the Linux keyring). Passwords saved by older versions are encrypted the next time the app saves.' },
          { type: 'improve', text: 'Passwords stay plain text only on Linux systems with no keyring, because Electron has no real protection there.' },
          { type: 'fix', text: 'The log file no longer records passwords, tokens or keys. Password-like text is scrubbed, long command output and SQL are cut to 200 characters, and failed SQL imports no longer log the statement. Old log entries stay until you clear the log.' },
        ],
      },
      {
        label: 'Custom Themes',
        icon: Sliders,
        color: '#c084fc',
        items: [
          { type: 'feat', text: 'Import a theme from a JSON file in Settings (name, light or dark base, and colors). Any color you leave out comes from the base theme. A Template button downloads an example file.' },
          { type: 'feat', text: 'Themes can also come from folders: the installer themes folder, the folder in the SEROP_THEMES_DIR environment variable, and a themes folder in the app data folder. Settings has Themes folder and Reload buttons.' },
          { type: 'improve', text: 'Theme files are checked before use. Invalid colors, values like url(...), files over 20 KB, and more than 20 imported themes are refused with a clear message.' },
          { type: 'improve', text: 'The terminal and editor follow custom theme colors.' },
        ],
      },
      {
        label: 'Housekeeping',
        icon: Layers,
        color: '#93c5fd',
        items: [
          { type: 'fix', text: 'Removed a stray vite config timestamp file that was committed by mistake and ignored it in git.' },
        ],
      },
    ],
  },
  {
    version: '2.2.0',
    codename: 'Steady Slate',
    date: '2026-09-23',
    summary:
      'Improves the Serop Commands dropdown with most-recently-used ordering and a way to hide recipe files without touching your server, and lays the first foundation-primitives phase of a broader UI/UX modernization pass — shared Button, Input, Textarea, SectionLabel, Card, and EmptyState components now back several existing screens with no behavior change.',
    groups: [
      {
        label: 'Serop Commands Dropdown',
        icon: ListOrdered,
        color: '#fbbf24',
        items: [
          { type: 'feat', text: 'Selecting a .serop recipe file now promotes it to the top of the dropdown, so the one you used most recently is always closest at hand.' },
          { type: 'feat', text: 'Added a hide/restore control on each recipe file in the dropdown — hiding is stored locally per project and never touches the .serop files on your server.' },
        ],
      },
      {
        label: 'UI Foundation & Consistency',
        icon: Layers,
        color: '#93c5fd',
        items: [
          { type: 'core', text: 'Introduced shared Button, Input, Textarea, SectionLabel, Card, and EmptyState components to replace hand-rolled, drifted styling across the app.' },
          { type: 'improve', text: 'Standardized corner-radius usage app-wide: small controls now use a tighter radius, containers and text fields a slightly larger one, applied consistently everywhere the new components land.' },
          { type: 'fix', text: 'Fixed a missing hover state on the "Run edited" deploy shortcut button so it matches every other primary action button in the app.' },
        ],
      },
    ],
  },
  {
    version: '2.1.0',
    codename: 'Prism Break',
    date: '2026-08-07',
    summary:
      'Adds Light and Tokyo Night themes with a visual theme picker, keeps terminals and the built-in editor in sync with the active theme, removes the native macOS menu in favor of title-bar shortcuts, surfaces terminal connection status, and makes file and folder creation inline in the file trees.',
    groups: [
      {
        label: 'Theming & Appearance',
        icon: Sliders,
        color: '#93c5fd',
        items: [
          { type: 'feat', text: 'Added Light and Tokyo Night themes alongside Default and Glassy Terminal, with a visual swatch-based theme picker in Settings.' },
          { type: 'improve', text: 'Terminals and the built-in editor now follow the active theme background and accent colors.' },
        ],
      },
      {
        label: 'Title Bar & Shortcuts',
        icon: Keyboard,
        color: '#f0abfc',
        items: [
          { type: 'feat', text: 'Removed the native macOS application menu and moved core actions into the app\'s custom title bar.' },
          { type: 'feat', text: 'Added keyboard shortcuts (Cmd/Ctrl+Q/R/B/O for quit, reload, browser refresh, and open, plus Cmd/Ctrl+C/V/X/A/Z/Y for editing actions) with input-aware handling.' },
        ],
      },
      {
        label: 'Terminal Reliability',
        icon: TerminalSquare,
        color: '#6ee7b7',
        items: [
          { type: 'improve', text: 'Terminal tabs and project terminals now show live connection status with status dots and a "Session ended - Reconnect" banner when a shell drops.' },
        ],
      },
      {
        label: 'File Trees',
        icon: GitBranch,
        color: '#fbbf24',
        items: [
          { type: 'feat', text: 'New File / New Folder inputs now appear inline inside the target folder in both the file and project trees, and the target folder auto-expands so the input is visible.' },
        ],
      },
    ],
  },
  {
    version: '2.0.1',
    codename: 'Glass Harbor',
    date: '2026-06-12',
    summary:
      'This release adds real local workspace support, the new `serop` folder launcher, inline SQL row editing, a glassy terminal-style appearance option, and a much more capable deploy assistant with cleaner chat rendering and project-aware command suggestions.',
    groups: [
      {
        label: 'Local Workspace Mode',
        icon: TerminalSquare,
        color: '#93c5fd',
        items: [
          { type: 'feat', text: 'Added a Local Workspace connection type so you can open a folder from your own machine inside Server Operator without SSH.' },
          { type: 'feat', text: 'Local workspaces now support file browsing, terminal access, Docker inspection, compose logs, database tooling, deploy commands, and `.serop` shortcuts.' },
          { type: 'feat', text: 'Added startup folder handoff so launching the app with a folder automatically opens it as a local workspace profile.' },
          { type: 'feat', text: 'Added the new `serop` launcher flow so `serop .` opens Server Operator directly in the current directory.' },
        ],
      },
      {
        label: 'Deploy Assistant & Shortcuts',
        icon: Sparkles,
        color: '#f0abfc',
        items: [
          { type: 'improve', text: 'Deploy AI chat now returns real answers plus optional runnable commands instead of command-only output.' },
          { type: 'improve', text: 'Added response parsing, malformed-tag recovery, model fallback on Groq rate limits, and cleaner command presentation cards.' },
          { type: 'fix', text: 'Normalized deploy project paths to absolute remote paths so project switching no longer breaks with relative `cd` commands.' },
          { type: 'feat', text: 'Moved deploy project chips, context, and `.serop` shortcuts into the main sidebar with accordion-based command editing and direct run actions.' },
        ],
      },
      {
        label: 'Database Editing & Appearance',
        icon: Database,
        color: '#6ee7b7',
        items: [
          { type: 'feat', text: 'Added first-pass inline table editing for SQL databases, including row update, insert, and delete actions for table browse views.' },
          { type: 'improve', text: 'Table metadata is now used to detect primary keys and build safer row predicates for edits and deletes.' },
          { type: 'feat', text: 'Added a new Glassy Terminal appearance mode for a transparent, blurred, Linux-terminal-inspired desktop theme.' },
        ],
      },
    ],
  },
  {
    version: '1.0.1',
    codename: 'Amber Anchor',
    date: '2026-06-02',
    summary:
      'This release introduces critical SSH stability improvements, a connection queuing manager to prevent session exhaustion, custom toggles, password visibility eye toggles, multi-architecture macOS build support, Tailwind CSS v4 styling migration, and significant CPU optimization by removing redundant periodic uptime monitoring loops.',
    groups: [
      {
        label: 'SSH Stability & Queuing',
        icon: Shield,
        color: '#a7f3d0',
        items: [
          { type: 'feat', text: 'Implemented a sequential FIFO Promise queue (connectionQueues) to serialize remote execution requests and prevent MaxSessions channel open failures.' },
          { type: 'feat', text: 'Added SSH keepalive heartbeats (keepaliveInterval: 10000, keepaliveCountMax: 3) to automatically teardown dead or timed-out connection sockets.' },
          { type: 'fix', text: 'Cleared connection queue state upon socket closure, errors, or idle timeout evictions to prevent reference memory leaks.' },
          { type: 'improve', text: 'Completely removed the 60-second periodic background uptime monitoring checks to eliminate unnecessary SSH load on servers.' },
        ],
      },
      {
        label: 'Visual Refinements & Controls',
        icon: Sliders,
        color: '#f0abfc',
        items: [
          { type: 'feat', text: 'Integrated an interactive eye icon visibility toggle for masked server passwords under the Authentication table column.' },
          { type: 'feat', text: 'Replaced native browser checkboxes across server configuration forms, Docker views, and settings with sleek custom React buttons.' },
          { type: 'fix', text: 'Fixed bottom terminal active checks to prevent active SSH stream sessions from unmounting and disconnecting during drawer toggles.' },
          { type: 'improve', text: 'Migrated custom UI styling and theme colors to Tailwind CSS v4 design specifications.' },
        ],
      },
      {
        label: 'Deployment & Core Infrastructure',
        icon: Sparkles,
        color: '#fb923c',
        items: [
          { type: 'feat', text: 'Configured explicit multi-arch macOS targets supporting both Apple Silicon (ARM64) and Intel (x64) architectures.' },
          { type: 'improve', text: 'Refined Certbot automatic SSL detection and status verification logic for server domains.' },
          { type: 'improve', text: 'Optimized Tor SOCKS5 proxy toggle defaults for SSH connections.' },
        ],
      },
    ],
  },
  {
    version: '1.0.0',
    codename: 'Cobalt Catalyst',
    date: '2026-05-27',
    summary:
      'The first full release of Serop — a desktop server management suite built on Electron, React, and SSH. Cobalt Catalyst introduces an auto-updating notification system, a custom app logo icon, and a default-disabled feature toggling mechanism.',
    groups: [
      {
        label: 'Auto-Update System',
        icon: Sparkles,
        color: '#a7f3d0',
        items: [
          { type: 'feat', text: 'GitHub Releases API silent check to automatically check for new versions on launch' },
          { type: 'feat', text: 'Non-intrusive floating toast alerts for new release tags with an expandable changelog body' },
          { type: 'feat', text: 'Persistent version dismissals stored in local storage to prevent duplicate alerts' },
          { type: 'feat', text: 'Check for Updates option inside the application Help menu' },
        ],
      },
      {
        label: 'Visual Identity & Custom Icon',
        icon: Sliders,
        color: '#f0abfc',
        items: [
          { type: 'feat', text: 'New custom-designed squircle brand logo mark deployed at all standard system icon sizes' },
          { type: 'feat', text: 'Support for dynamic Dock icon loading at runtime during macOS development' },
        ],
      },
      {
        label: 'Disabled-by-Default Feature Suite',
        icon: Sliders,
        color: '#fb923c',
        items: [
          { type: 'feat', text: 'All optional server and deployment modules disabled by default on clean installations' },
          { type: 'feat', text: 'On-demand opt-in control panel allowing users to only turn on features they require' },
        ],
      },
      {
        label: 'SQL Query Runner',
        icon: Database,
        color: '#6ee7b7',
        items: [
          { type: 'feat', text: 'Monaco Editor input with SQL syntax highlighting for MySQL and PostgreSQL' },
          { type: 'feat', text: 'Run button that executes queries over the SSH-tunneled database connection' },
          { type: 'feat', text: 'Paginated results table with row count and execution time display' },
          { type: 'feat', text: 'Inline error reporting for database and connection failures' },
          { type: 'feat', text: 'Autocomplete for table names pulled from the live schema' },
        ],
      },
      {
        label: 'Git Deployment Pipeline',
        icon: GitBranch,
        color: '#93c5fd',
        items: [
          { type: 'feat', text: 'Server + project directory selector with one-click Deploy action' },
          { type: 'feat', text: 'SSHes in and runs git pull, npm install / pip install, migrations, and service restart' },
          { type: 'feat', text: 'Supports pm2 restart and systemctl restart as service managers' },
          { type: 'feat', text: 'Real-time output streamed into the integrated terminal during deployment' },
          { type: 'feat', text: 'Terminal input is locked while a deployment is in progress' },
        ],
      },
      {
        label: 'Deployment History & Rollbacks',
        icon: History,
        color: '#fbbf24',
        items: [
          { type: 'feat', text: 'All deploys logged to a local SQLite table (timestamp, branch, commit hash, status, output)' },
          { type: 'feat', text: 'Per-server/project deploy history list with colored success/failure badges' },
          { type: 'feat', text: 'Visual log viewer with expandable terminal output per deploy entry' },
          { type: 'feat', text: 'Rollback button — SSHes in, runs git checkout <commit>, and restarts the service' },
        ],
      },
      {
        label: 'Terminal Snippet Library',
        icon: TerminalSquare,
        color: '#d8b4fe',
        items: [
          { type: 'feat', text: 'Save commands with a title, description, and body to a persistent local library' },
          { type: 'feat', text: 'Searchable side panel with instant fuzzy filtering across all snippets' },
          { type: 'feat', text: 'Click a snippet to paste it directly into the active terminal' },
          { type: 'feat', text: 'Variable placeholder support: {{domain}}, {{port}}, etc. — prompts for values before pasting' },
          { type: 'feat', text: 'Copy-to-clipboard button on every snippet card' },
          { type: 'feat', text: 'Seed snippets included out of the box (nginx reload, pm2 status, docker prune, etc.)' },
        ],
      },
      {
        label: 'Core Infrastructure',
        icon: Shield,
        color: '#34d399',
        items: [
          { type: 'core', text: 'Electron + React + TypeScript foundation with Vite bundler' },
          { type: 'core', text: 'SSH connection manager with EC2 key-pair, password, and Cloudflare Tunnel modes' },
          { type: 'core', text: 'Tor SOCKS5 proxy support for anonymous SSH connections' },
          { type: 'core', text: 'Remote file explorer with Monaco editor, uploads, downloads, and search' },
          { type: 'core', text: 'Docker container monitor — logs, rebuilds, and service status management' },
          { type: 'core', text: 'Server admin panel with OS info, service controller, and performance charts' },
          { type: 'core', text: 'Config creator wizards for systemd units and Nginx reverse-proxy blocks' },
          { type: 'core', text: 'AI assistant integration for shell diagnostics and query optimization' },
          { type: 'core', text: 'Persistent markdown notes synced with the Monaco editor workspace' },
        ],
      },
    ],
  },
];
