import { render } from 'preact';
import '../styles/tokens.css';
import '../styles/components.css';
import '../styles/popup.css';
import { PopupApp } from './App';

const root = document.getElementById('app');
if (root) {
  render(<PopupApp />, root);
}
