# Changelog

## 3.2.0 "Extra Hands" - 2027-01-02

### Claude
- Claude Code and Claude Desktop can use Serop. Switch it on in Settings, Claude, and choose the servers it may use.
- Claude can look at files, containers and logs by itself. Before it runs a command, changes something or queries a database, you see exactly what and decide.
- It is off at first, production servers are off until you choose them, and saved passwords and keys are never sent.

### Windows
- The terminal works for local projects: you see what you type and Enter runs it.
- Project folders on a drive such as C: open at the right path and show their own name.

### Database
- The connect page has a search, a filter by type and a Connect button on each row. The form opens from New connection.
- Stopped containers are no longer listed as running, and apps and backup jobs are no longer taken for databases.

### Servers
- Open ports shows every port, IPv6 included, with the program behind it and who can reach it.
- New from Template saves the result as a file on the server, and every field has a label.
- Web Server shows the NGINX buttons that fit its state, and cron jobs as a table.

### Projects and settings
- The Projects panel shows one project at a time, with a list you can search.
- App and terminal themes are shown as small previews, and the editor settings are in Settings too.
- Connection problems are explained in plain words, with a Try again button in the file explorer.
- Ask AI is no longer cut off in a small window.

## 3.1.0 "One Click" - 2027-01-02

### Deploy
- Every command of a project in one list: run it with one click, see what is running and how the last run ended, and stop it.
- Pin, edit, schedule or delete a command from its menu. New deploy commands are written for you from a few questions.
- Commands that can delete or overwrite data ask before they run.
- Git deploy is replaced by deploy commands. To undo an update, open Git, pick a commit and go back to that version.
- Server admin is now its own Web Server screen, and the config creators are under New from template in the file menus.
- One-line commands below a [Name] block in a .serop file are read correctly. Before, they were added to the command above.

### Database
- Each column type has its own editor: a calendar for dates, lists for booleans and enums, a clock for times, and a JSON editor with colours.
- A value that does not fit the column turns red with the reason, before you save.
- SQL suggestions open at the cursor, not far away from it.
- Long numbers inside JSON are no longer rounded, and Esc always cancels an edit.
- Tables are grouped by schema name when a PostgreSQL database has more than one.

### Logs
- Compose Logs lists the compose projects on the server by itself. Click a service to follow its log.
- Find text, filter by level, pause, and save to a file. Errors and warnings are coloured and counted.
- Compose and container logs work for local folders. Before, they showed Docker's help text.
- A log stops running on the server when you leave it, and new lines no longer pull you down while you read older ones.

### Look and feel
- The screens shown before you connect are a simple list of your servers, and the side panel matches it.
- A failed connection is reported once instead of in several places.

## 3.0.2 "Fast Backup" - 2027-01-01

### Database
- Downloading a database is much faster. The server now makes and compresses the backup, instead of the app copying every row.
- PostgreSQL and MySQL backups now include views, functions and triggers. PostgreSQL backups also include every schema and the ID counters.
- Every database in the list has a download button, so you can save it without opening it. You see the size and speed, and can cancel.
- A backup is always made from the container you picked, and one that stops halfway is reported instead of saved.
- Emptying a database to run a .sql file checks the file first. On PostgreSQL, a failed import brings the old data back.

## 3.0.0 "Workbench" - 2027-01-01

### Workbench
- Drag, split, resize and hide panels, and save the layout as a workspace. Serop comes with workspaces for development, monitoring, databases and more.
- The command palette (Ctrl+Shift+P) runs any action, and every keyboard shortcut can be changed in Settings.
- The Inspector shows the details of what you select and lets you change them.
- Every screen now has the same compact look, in dark and light themes.

### Files
- One explorer for local folders and servers, with search inside files, permissions, archives, and copying between servers.
- Deleted and replaced files go to a trash folder, so you can get them back.
- Open any file by its path, such as one in /etc, and save protected files as root in one step.
- Creating a file with a name that already exists no longer empties the old file.
- Fast typing in the editor no longer loses letters.

### Database
- Click a container to connect and a table to see its rows. Tables and queries open in tabs.
- Sort, filter and edit rows in the table. Changes are saved together, or not at all.
- SQL suggests table and column names, can be stopped, and asks before changing a whole table.
- Changes to a SQLite file on a server are now saved on that server. Before, they were lost when you disconnected.
- Edits can no longer reach the wrong table or change identical rows, and blank fields in a new row are no longer saved as empty text.

### Terminal
- Commands are coloured while you type in bash and zsh, and the prompt shows the folder and git branch in colour.
- Choose from 12 colour themes or make your own, and set the font, size, cursor and prompt in Settings > Terminal.
- Ask AI in Deploy folds away to give the terminal the full width.
- Local terminals on Linux and macOS show a prompt and run full-screen tools, and closing one ends its shell.

## 2.20.1 "Stay Connected" - 2026-12-31

### Deploy
- The Deploy terminal no longer reconnects when you switch servers. Its output and running commands are still there when you switch back.
- The project you picked in Deploy is remembered for each server while its tab is open.
- Shortcuts and deploys run on the server you started them on, even if you switch right after clicking.

## 2.20.0 "Clear Deck" - 2026-12-29

### Sign-in
- The sign-in screen has a new look, says what guests can and cannot use, and can be dragged like any other window.
- While Serop waits for your browser you can cancel or open the sign-in page again, instead of waiting up to 5 minutes.
- If the CRM cannot be reached, Serop tells you before opening the browser.

### Docker
- Containers are now a compact list with search, status filters and running containers first, so many more fit on screen.
- Select several containers to start, restart or stop them together.

### Files
- The file tree shows icons by file type, open folders look open, long names get more room and arrow keys move through it.
- New File and New Folder at the top of a project in the Projects panel now show the name box.

### Easier to use
- The bottom panel starts closed as a slim bar, remembers whether you left it open, and stays out of screens that do not use it.
- Small text is larger, and grey text in the Default and Light themes is easier to read.
- The side bar groups its icons and fits small windows, and Disconnect no longer looks like signing out.
- Teams opens again. It was sending you to Servers.
- The deploy terminal no longer shows a line of setup code when it opens, and your own shell prompt hooks keep working.
- The "Deploying" label now also appears for commands started from Serop buttons.
- General notes no longer suggests storing server passwords, because notes are saved as plain text.

## 2.19.0 "Branch Out" - 2026-12-23

### Branches
- Branch names now show in the Deploy project list, the Deploy terminal header, the Files projects panel, the editor status bar and the Commands view.
- Branch names refresh on their own, so a checkout you type in the terminal shows up within about 15 seconds.
- When no branch is checked out, for example after a rollback, you see "no branch" and the commit instead of HEAD.

### Deploy
- Git deploy now starts with the branch the server is on, instead of always main.
- Git deploy warns you when the branch you chose is not the one checked out, because deploying merges it in rather than switching.
- After a rollback, Git deploy asks you to type the branch before it will run.
- The deploy popup no longer says local changes on the server are discarded. They are kept, and the deploy stops if they conflict with the pull.

## 2.18.3 "Clear Pick" - 2026-12-18

### Fixes
- The selected project in the deploy sidebar now has a rounded highlight with a check mark, easier to spot than the thin side bar.

## 2.18.2 "Smooth Scroll" - 2026-12-17

### Fixes
- Dropdowns (like the Serop recipe picker) no longer close when you scroll their list with the wheel or trackpad.

## 2.18.1 "Fine Detail" - 2026-12-06

### Disk
- Deleting or pruning in the disk usage view now opens an Are you sure popup: type confirm, then click OK.
- A Details button on each Docker row lists the individual images, containers, volumes and build cache entries, biggest first.
- Images, stopped containers and unused volumes can be deleted one at a time from that list. Ones in use are locked.

## 2.18.0 "Spring Clean" - 2026-12-06

### Disk
- Browse files in the disk usage view: open folders, see the size of every file and folder as bars, and go up a level.
- Every delete in the disk usage view now asks you to type the name to confirm, like Vercel: the Delete button stays off until it matches.
- Docker prunes ask you to type delete, truncating all logs asks for truncate, and trimming the journal asks for trim.
- System folders and Docker storage are locked in the browser, so they cannot be deleted by accident.

## 2.17.1 "Quick Look" - 2026-12-06

### Overview
- On a server's Overview, clicking the Disk card opens the same disk usage view.
- Closing the disk usage view refreshes the Health stats, so the Disk percentage shows the new number.

## 2.17.0 "Clean Sweep" - 2026-12-06

### Disk
- A new Disk usage button in Notes & Debug opens a view of the server's disk, with bars showing how full it is.
- Docker space is split into images, containers, volumes and build cache, with how much of each can be reclaimed.
- One-click clean buttons for Docker build cache, unused images and stopped containers. Each asks first and shows the exact command.
- The biggest container logs are listed by container name, and each can be emptied without stopping the container.
- The system journal can be trimmed to 200 MB, and the largest top-level folders are charted.
- Volumes have no clean button, so database data is not removed by accident.

## 2.16.6 "Separate Ways" - 2026-12-03

### Terminal
- Switching to another server now shows only that server's terminal tabs, instead of the previous server's tabs.
- Terminals on the server you switched away from keep running in the background, with their output, and are back when you switch back.

## 2.16.5 "In Sight" - 2026-11-30

### Files
- A progress bar shows the percentage and MB downloaded while a file downloads from a server.
- When a download finishes, a Saved message shows where the file is. If it fails, the message shows why.
- A file the server could not read is now reported as an error instead of being saved as an empty file.
- Downloads are written straight to disk over SFTP, so large files use less memory and no longer make other server commands wait.
- A failed download no longer overwrites the file you chose to replace.

## 2.16.4 "Ask First" - 2026-11-30

### Files
- Right-click a file and choose Download to save it to your computer, including database files, without connecting to them.

### Database
- Clicking a database file now asks before it connects.
- Selecting a server no longer searches it for database containers until you open the Database view.

## 2.16.3 "Steadfast" - 2026-11-18

### Deploy
- Switching to Team, Settings, Logs, API, Commands or Servers no longer closes the Deploy terminal, so a running deploy is no longer cancelled.
- A small Deploying pill appears in the corner while a background job or a terminal command is running, and takes you back to Deploy when clicked.


## 2.16.2 "Midnight" - 2026-11-16

### Themes
- New Midnight theme: deep navy with a soft violet accent and solid, readable panels.
- Glassy and Ember are removed. If you had one selected, the app falls back to Default.


### AI chat
- The Ask for a command box no longer shows a stray blue line across the input when it is focused.


## 2.16.1 "Glimmer" - 2026-11-16

### Cursor
- The terminal and editor cursor is a slim 2px bar with a soft glow in your theme's accent colour that fades in and out.
- The terminal cursor turns into a hollow outline when the terminal is not focused.

### Deploy
- Compose projects are full-width rows with the name, path, service count, service buttons, refresh and delete lined up.
- The Deploy sidebar lists projects instead of pills, gives each section an icon and shows a clear empty state with a Create starter shortcuts button.
- Ask for a command keeps its title on one line. The Groq key and model sit behind a small settings button once a key is saved, and example prompts are a list.

### AI chat
- Groq failures now say why: rejected key, blocked request, rate limit or no connection. Quotes and spaces around a pasted key are removed.
- If a model has been retired, the next model is tried. Longer answers no longer come back empty on reasoning models.

## 2.16.0 "Clearview" - 2026-11-16

### Updates
- The update panel shows what it is doing right now (contacting GitHub, downloading with MB done, installing), the time left, the download speed and the total time.
- Step icons for fetch, apply and reopen with a progress line between them, a pulsing ruler and a count-up percent.

### Settings
- New Settings header with the version, an icon on the Check for updates button and underline tabs.
- Optional module boxes line up in the same grid. The two Deploy boxes were pushed to the right.

### Themes
- New themes that are easier to read: Slate, Graphite, Ember and Paper, all with solid panels and strong text contrast.
- Removed Tokyo Night, Dracula, Nord, Gruvbox, Rosé Pine, Catppuccin, One Dark, Solarized, High Contrast and Monokai. Anyone using one of them is switched to Default.

## 2.15.1 "Caret" - 2026-11-16

### Improved
- Terminal and editor cursors get a soft accent glow. Terminal cursor is a blinking bar (hollow when unfocused) instead of a solid block. Editor cursor blinks clearly.

## 2.15.0 "Keyring" - 2026-11-16

### Added
- Six new themes: Catppuccin, One Dark, Solarized Dark, Solarized Light, High Contrast, Monokai.
- "Check for updates" button in Settings.
- Optional key passphrase for servers that sign in with an SSH key, so encrypted OpenSSH keys work. Saved in the OS keychain and expires after 30 days; re-enter it in the server's edit form.

### Fixed
- "Cannot parse privateKey: Encrypted private OpenSSH key detected, but no passphrase given".
