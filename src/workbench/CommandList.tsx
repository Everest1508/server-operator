import { commandEntry } from './Menu';
import { runCommand } from './commands';

/** What an empty area offers: a few commands with their shortcuts, so people learn the keys where they need them. */
export function CommandList({ title, ids }: { title: string; ids: string[] }) {
  return (
    <div className="wb-command-list">
      <p>{title}</p>
      <ul>
        {ids.map((id) => {
          const entry = commandEntry(id);
          return (
            <li key={id}>
              <button type="button" disabled={entry.disabled} onClick={() => runCommand(id)}><span>{entry.label}</span>{entry.shortcut && <kbd>{entry.shortcut}</kbd>}</button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
