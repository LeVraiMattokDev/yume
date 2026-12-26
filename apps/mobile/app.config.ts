import type { ExpoConfig } from "expo/config";
import desktop from "../desktop/package.json";

/**
 * Set by whoever publishes the app, never committed:
 * - EAS_PROJECT_ID: the Expo project, without which there are no push notifications;
 * - GOOGLE_SERVICES_JSON: path of the Firebase file, for push notifications on Android.
 */
const { EAS_PROJECT_ID, GOOGLE_SERVICES_JSON } = process.env;

const SKY = "#1d4a9f";

const config: ExpoConfig = {
  name: "Yume",
  slug: "yume",
  scheme: "yume",
  // The app and the daemon it talks to go by the same version.
  version: desktop.version,
  orientation: "default",
  userInterfaceStyle: "automatic",
  // Full-bleed square: iOS draws the rounded mask itself.
  icon: "../desktop/public/icons/maskable-512.png",
  backgroundColor: "#f7f9fd",
  ios: {
    bundleIdentifier: "ch.mattok.yume",
    supportsTablet: true,
    icon: "../desktop/public/icons/maskable-512.png",
    config: { usesNonExemptEncryption: false },
    infoPlist: {
      NSCameraUsageDescription: "Yume scans the code your computer shows, and takes the pictures you send.",
      NSPhotoLibraryUsageDescription: "Yume sends the pictures you pick to your agent.",
    },
  },
  android: {
    package: "ch.mattok.yume",
    adaptiveIcon: { foregroundImage: "../desktop/public/icons/maskable-512.png", backgroundColor: SKY },
    ...(GOOGLE_SERVICES_JSON ? { googleServicesFile: GOOGLE_SERVICES_JSON } : {}),
    // Asked for by libraries, not used.
    blockedPermissions: ["android.permission.RECORD_AUDIO", "android.permission.SYSTEM_ALERT_WINDOW", "android.permission.READ_EXTERNAL_STORAGE", "android.permission.WRITE_EXTERNAL_STORAGE"],
  },
  plugins: [
    "expo-router",
    "expo-font",
    "expo-localization",
    "expo-secure-store",
    "expo-system-ui",
    ["expo-splash-screen", { image: "../desktop/public/icons/maskable-512.png", imageWidth: 120, backgroundColor: SKY }],
    ["expo-camera", { cameraPermission: "Yume scans the code your computer shows, and takes the pictures you send.", microphonePermission: false, recordAudioAndroid: false }],
    ["expo-image-picker", { photosPermission: "Yume sends the pictures you pick to your agent.", cameraPermission: "Yume scans the code your computer shows, and takes the pictures you send.", microphonePermission: false }],
    ["expo-notifications", { icon: "./assets/notification.png", color: "#2b62c4" }],
  ],
  experiments: { typedRoutes: false },
  extra: EAS_PROJECT_ID ? { eas: { projectId: EAS_PROJECT_ID } } : {},
};

export default config;
