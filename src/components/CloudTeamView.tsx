import { useEffect, useState } from 'react';
import { Bell, FolderGit2, LogIn } from 'lucide-react';
import { Field, Message, Section } from './ui/view';
import type { ServerConnection } from '../types';
import { Select } from './Select';
import {
  ApiProject,
  ApiTeam,
  createTeam,
  inviteToTeam,
  listMyProjects,
  projectToConnection,
  listTeams,
  markNotificationRead,
} from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { Button } from './ui/Button';
import { Input } from './ui/Input';


interface CloudTeamViewProps {
  onConnectServer?: (server: ServerConnection) => void;
  connectingToId?: string | null;
}

export function CloudTeamView({ onConnectServer, connectingToId }: CloudTeamViewProps) {
  const { user, logout, notifications, refreshInbox } = useAuth();
  const [teams, setTeams] = useState<ApiTeam[]>([]);
  const [projects, setProjects] = useState<ApiProject[]>([]);
  const [teamName, setTeamName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const loadData = async () => {
    if (user?.isGuest) return; // nothing to load without an account
    try {
      const [teamsRes, projectsRes] = await Promise.all([
        listTeams(),
        listMyProjects().catch(() => ({ projects: [] as ApiProject[] })),
      ]);
      setTeams(teamsRes.teams);
      setProjects(projectsRes.projects);
      if (!selectedTeamId && teamsRes.teams[0]) setSelectedTeamId(teamsRes.teams[0].id);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load cloud data');
    }
  };

  useEffect(() => {
    loadData();
    refreshInbox();
  }, [refreshInbox]);

  const handleCreateTeam = async () => {
    if (!teamName.trim()) return;
    setMessage('');
    try {
      await createTeam(teamName.trim());
      setTeamName('');
      setMessage('Team created.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create team');
    }
  };

  const handleInvite = async () => {
    if (!selectedTeamId || !inviteEmail.trim()) return;
    setMessage('');
    try {
      await inviteToTeam(selectedTeamId, inviteEmail.trim());
      setInviteEmail('');
      setMessage('Added to team.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add teammate');
    }
  };

  const handleDismissNotification = async (notificationId: string) => {
    try {
      await markNotificationRead(notificationId);
      await refreshInbox();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to dismiss notification');
    }
  };

  const handleOpenProject = (project: ApiProject) => {
    setMessage('');
    setError('');
    const connection = projectToConnection(project);
    if (onConnectServer) onConnectServer(connection);
    else window.dispatchEvent(new CustomEvent('connect-shared-server', { detail: { server: connection } }));
    setMessage(`Opening "${project.name}"…`);
  };

  const unreadNotifications = notifications.filter((n) => !n.readAt);

  return (
    <div className="wb-page">
      {(message || error) && <div className="p-3 pb-0"><Message tone={error ? 'error' : 'info'}>{error || message}</Message></div>}

      {user?.isGuest && (
        <Section id="team-account" title="Account" note="You are using Serop as a guest. Sign in to work with teams and shared projects.">
          <div><Button size="sm" onClick={logout}><LogIn size={12} />Sign in</Button></div>
        </Section>
      )}

      <Section id="team-projects" title="Your projects" count={projects.length || undefined} flush note="Opening one shows only that project's Docker containers and logs.">
        {projects.length === 0 ? <p className="wb-note px-3">None yet. Ask a team admin for access.</p> : projects.map((p) => (
          <div key={p.id} className="wb-list-row">
            <FolderGit2 size={14} strokeWidth={1.75} />
            <span className="truncate">{p.name}</span>
            <span className="end"><Button variant="outline" size="sm" loading={connectingToId === `project:${p.id}`} onClick={() => handleOpenProject(p)}>Open</Button></span>
          </div>
        ))}
      </Section>

      {!user?.isGuest && (
        <Section id="team-teams" title="Teams">
          {teams.length > 0 && <Field label="Team"><Select size="sm" value={selectedTeamId} onChange={setSelectedTeamId} options={teams.map((t) => ({ value: t.id, label: `${t.name} (${t.role})` }))} /></Field>}
          {selectedTeamId && (
            <Field label="Add a teammate" htmlFor="team-invite">
              <div className="flex gap-1.5"><Input size="sm" id="team-invite" type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void handleInvite(); }} placeholder="name@company.com" /><Button variant="outline" size="sm" disabled={!inviteEmail.trim()} onClick={handleInvite}>Add</Button></div>
            </Field>
          )}
          <Field label="New team" htmlFor="team-new">
            <div className="flex gap-1.5"><Input size="sm" id="team-new" value={teamName} onChange={(e) => setTeamName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void handleCreateTeam(); }} placeholder="Team name" /><Button variant="outline" size="sm" disabled={!teamName.trim()} onClick={handleCreateTeam}>Create</Button></div>
          </Field>
        </Section>
      )}

      <Section id="team-inbox" title="Inbox" count={unreadNotifications.length || undefined} flush>
        {unreadNotifications.length === 0 ? <p className="wb-note px-3">Nothing new.</p> : unreadNotifications.map((n) => (
          <div key={n.id} className="wb-list-row">
            <Bell size={14} strokeWidth={1.75} />
            <span className="min-w-0"><span className="block truncate">{n.title}</span><span className="block text-text-muted">{n.body}</span></span>
            <span className="end"><Button variant="outline" size="sm" onClick={() => handleDismissNotification(n.id)}>Dismiss</Button></span>
          </div>
        ))}
      </Section>
    </div>
  );
}
