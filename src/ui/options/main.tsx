import { render } from 'preact';
import '../styles/tokens.css';
import '../styles/components.css';
import '../styles/options.css';
import { OptionsApp } from './App';

const root = document.getElementById('app');
if (root) {
  render(<OptionsApp />, root);
}
