import { Component, render, type ComponentChildren, type JSX } from 'preact';
import '../styles/tokens.css';
import '../styles/components.css';
import '../styles/popup.css';
import { openDashboard } from '../lib/api';
import { PopupApp } from './App';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class PopupErrorBoundary extends Component<{ children: ComponentChildren }, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false, message: '' };

  static override getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'Unexpected popup error',
    };
  }

  override render(): JSX.Element {
    if (this.state.hasError) {
      return (
        <div class="ytpp-popup" style={{ padding: '20px', justifyContent: 'center', gap: '12px' }}>
          <div class="ytpp-card ytpp-card-pad" style={{ textAlign: 'center' }}>
            <h1 class="ytpp-empty-title" style={{ marginBottom: '6px' }}>
              YTPP Popup Recovery
            </h1>
            <p class="ytpp-empty-desc" style={{ marginBottom: '14px' }}>
              {this.state.message || 'The popup encountered an unexpected error.'}
            </p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: '8px' }}>
              <button
                type="button"
                class="ytpp-btn ytpp-btn-primary ytpp-btn-sm"
                onClick={() => this.setState({ hasError: false, message: '' })}
              >
                Retry
              </button>
              <button
                type="button"
                class="ytpp-btn ytpp-btn-sm"
                onClick={() => void openDashboard()}
              >
                Open Dashboard
              </button>
            </div>
          </div>
        </div>
      );
    }
    return <>{this.props.children}</>;
  }
}

const root = document.getElementById('app');
if (root) {
  render(
    <PopupErrorBoundary>
      <PopupApp />
    </PopupErrorBoundary>,
    root,
  );
}
