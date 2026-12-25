import './ui/style.css';
import { App } from './app';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const ui = document.getElementById('ui') as HTMLElement;

try {
  const app = new App(canvas, ui);
  void app.start();
  // Lets the smoke test and curious players look inside while developing.
  if (import.meta.env.DEV) (window as unknown as { app: App }).app = app;
} catch (e) {
  console.error(e);
  ui.innerHTML = '<div class="loading"><p>This game needs WebGL 2.<br>Please try a current version of a desktop browser with hardware acceleration switched on.</p></div>';
}
