import { Config } from "@remotion/cli/config";
Config.setVideoImageFormat("jpeg");
Config.setJpegQuality(96);
Config.setColorSpace("bt709");
Config.setConcurrency(5);
Config.setOffthreadVideoCacheSizeInBytes(700 * 1024 * 1024);
Config.setChromiumOpenGlRenderer("swangle");
// Point CHROME at a chrome-headless-shell to skip the download Remotion does on the first render.
if (process.env.CHROME) Config.setBrowserExecutable(process.env.CHROME);
