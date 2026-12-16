// The app, then the background task that saves bank SMS arriving while it is closed
// (registered when the bundle loads, before Android can start it).
import 'expo-router/entry';
import './src/platform/sms-task';
