import { Component, type ReactNode } from 'react';

/**
 * What is shown when drawing the app fails: without it the page would go blank. Decks and the game in progress are
 * already saved in this browser (every action is, as it's taken), so the way back is to load the page again.
 */
export class Oops extends Component<{ children: ReactNode }, { failed: Error | null }> {
  override state = { failed: null as Error | null };
  static getDerivedStateFromError(failed: unknown) {
    return { failed: failed instanceof Error ? failed : new Error(String(failed)) };
  }
  private go(hash: string) {
    location.hash = hash;
    location.reload();
  }
  override render() {
    const { failed } = this.state;
    if (!failed) return this.props.children;
    let saved = false;
    try {
      saved = Boolean(localStorage.getItem('mtg-game-v1'));
    } catch {
      /* none that can be read */
    }
    return (
      <main className="page oops" role="alert">
        <h1 className="page-title">That broke the page</h1>
        <p>{saved ? 'Your game is saved up to the last action, and so are your decks.' : 'Your decks are saved.'}</p>
        <div className="btn-row">
          {saved && (
            <button type="button" className="primary big" onClick={() => this.go('#/play?resume')}>
              Back to the game
            </button>
          )}
          <button type="button" className={saved ? 'secondary big' : 'primary big'} onClick={() => this.go('#/')}>
            Start page
          </button>
        </div>
        <p className="muted small">What went wrong: {failed.message}</p>
      </main>
    );
  }
}
