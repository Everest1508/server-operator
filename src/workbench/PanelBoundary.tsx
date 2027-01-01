import { Component, type ErrorInfo, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import { EmptyState } from '../components/ui/EmptyState';
import { Button } from '../components/ui/Button';
import { logActivity } from './activityLog';

/** Keeps a crash inside one panel: the rest of the window, and its shells, carry on. */
export class PanelBoundary extends Component<{ name: string; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    logActivity('error', this.props.name, error.message, `${error.stack ?? ''}\n${info.componentStack ?? ''}`);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <EmptyState
        icon={TriangleAlert}
        title={`${this.props.name} stopped working`}
        message={this.state.error.message}
        action={<Button variant="outline" onClick={() => this.setState({ error: null })}>Try again</Button>}
      />
    );
  }
}
