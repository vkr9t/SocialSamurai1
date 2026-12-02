/**
 * Catches a crash in one part of the page and shows a way out, instead of a blank screen.
 * A failed lazy chunk (usually: a new version was deployed while the tab was open) asks for a reload.
 */
import React from 'react';

interface Props {
  children: React.ReactNode;
  /** Where "Back to home" goes; without it the button reloads the page at /. */
  onHome?: () => void;
  /** When this changes (e.g. the user moves to another view), a shown error is cleared. */
  resetKey?: string;
}

interface State {
  error: Error | null;
  resetKey?: string;
}

const isChunkError = (e: Error) => /dynamically imported module|Importing a module script failed|error loading dynamically|Failed to fetch/i.test(e.message);

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.resetKey ? { error: null, resetKey: props.resetKey } : null;
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[app] crashed:', error, info.componentStack);
  }

  private home = () => {
    if (this.props.onHome) {
      this.setState({ error: null });
      this.props.onHome();
    } else window.location.assign('/');
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const stale = isChunkError(error);
    return (
      <div role="alert" className="flex min-h-screen items-center justify-center bg-[#0b0b0e] p-6 text-center">
        <div className="max-w-md">
          <img src="/brand/mark.webp" alt="" width={44} height={48} className="mx-auto h-12 w-auto opacity-80" />
          <h1 className="mt-6 text-[24px] font-semibold text-white">{stale ? 'SocialSamurai has been updated.' : 'Something went wrong.'}</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-white/60">
            {stale ? 'Reload to get the latest version. Your saved work is safe.' : 'This part of the page hit an error. Your saved work is safe — reload to try again.'}
          </p>
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-full bg-white px-5 py-2.5 text-[14.5px] font-medium text-black hover:bg-white/90"
            >
              Reload
            </button>
            {!stale && (
              <button type="button" onClick={this.home} className="rounded-full px-5 py-2.5 text-[14.5px] text-white/80 ring-1 ring-white/20 hover:bg-white/5">
                Back to home
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
