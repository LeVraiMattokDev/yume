import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import type { Picture } from "../state/store.ts";

/** Agents scale larger pictures down anyway, and they take long over a phone network. */
const LONGEST_SIDE = 2048;
/** The same limit as the daemon. */
export const MAX_PICTURES = 10;

async function prepare(asset: ImagePicker.ImagePickerAsset, index: number): Promise<Picture> {
  const context = ImageManipulator.manipulate(asset.uri);
  if (Math.max(asset.width, asset.height) > LONGEST_SIDE) context.resize(asset.width >= asset.height ? { width: LONGEST_SIDE } : { height: LONGEST_SIDE });
  const image = await context.renderAsync();
  // JPEG for all: iPhones take HEIC pictures, which agents do not read. It also leaves out where the picture was taken.
  const { uri, base64 } = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85, base64: true });
  const name = asset.fileName?.replace(/\.\w+$/, "") || `photo-${Date.now()}-${index + 1}`;
  return { uri, name: `${name}.jpg`, mime: "image/jpeg", dataBase64: base64 ?? "" };
}

/** Null when the phone does not let Yume use its camera. */
export async function takePhoto(): Promise<Picture[] | null> {
  if (!(await ImagePicker.requestCameraPermissionsAsync()).granted) return null;
  const { assets } = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 1 });
  return Promise.all((assets ?? []).map(prepare));
}

/** The picker of the system: it needs no permission, and only gives what is picked. */
export async function pickPhotos(room: number): Promise<Picture[]> {
  const { assets } = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1, allowsMultipleSelection: room > 1, selectionLimit: room });
  return Promise.all((assets ?? []).slice(0, room).map(prepare));
}
