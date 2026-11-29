import { registerRootComponent } from 'expo';

import App from './App';
import { installWebPlaybackRejectionGuard } from './src/lib/webPlaybackRejection';

// Silence the browser's benign play()/pause() race before any player mounts.
installWebPlaybackRejectionGuard();

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
