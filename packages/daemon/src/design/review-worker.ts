import { parentPort, workerData } from "node:worker_threads";
import { reviewDesign } from "./review.ts";

parentPort!.postMessage(reviewDesign(workerData as string));
