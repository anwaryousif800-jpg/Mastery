import type { CapacitorConfig } from '@capacitor/cli';

const rawChannel = (process.env.ITQAN_APP_CHANNEL || process.env.VITE_APP_CHANNEL || '').trim().toLowerCase();
const legacyEnv = (process.env.ITQAN_APP_ENV || process.env.VITE_APP_ENV || '').trim().toLowerCase();
const isBeta = rawChannel === 'beta' || rawChannel === 'staging' || legacyEnv === 'beta' || legacyEnv === 'staging';

const config: CapacitorConfig = {
  appId: isBeta ? 'com.itqan.exams.beta' : 'com.itqan.exams',
  appName: isBeta ? 'إتقان بروفا' : 'إتقان',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1500,
      backgroundColor: isBeta ? '#1E1B4B' : '#070B14',
      showSpinner: false,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: isBeta ? '#1E1B4B' : '#070B14',
    },
    SocialLogin: {
      providers: {
        google: true,
        facebook: false,
        apple: false,
        twitter: false,
      },
    },
  },
};

export default config;
