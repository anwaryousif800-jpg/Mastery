import type { CapacitorConfig } from '@capacitor/cli';

const isStaging = process.env.ITQAN_APP_ENV === 'staging';

const config: CapacitorConfig = {
  appId: isStaging ? 'com.itqan.exams.staging' : 'com.itqan.exams',
  appName: isStaging ? 'إتقان (تجريبي)' : 'إتقان',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1500,
      backgroundColor: isStaging ? '#0B1220' : '#070B14',
      showSpinner: false,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: isStaging ? '#0B1220' : '#070B14',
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
