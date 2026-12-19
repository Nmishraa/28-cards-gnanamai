import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.gnanamai.cards28',
  appName: '28 Cards-Gnanamai',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    iosScheme: 'capacitor',
    allowNavigation: ['28count.gnanamai.com', '28cards.gnanamai.com', '7cards.gnanamai.com', '*.gnanamai.com']
  },
  android: {
    backgroundColor: '#062B1A',
    allowMixedContent: false
  },
  ios: {
    backgroundColor: '#062B1A',
    contentInset: 'always',
    preferredContentMode: 'mobile'
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: 'DARK',
      backgroundColor: '#062B1A'
    },
    SplashScreen: {
      launchShowDuration: 1500,
      launchAutoHide: true,
      backgroundColor: '#062B1A',
      showSpinner: false
    }
  }
};

export default config;
