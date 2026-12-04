import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  setDoc,
  where,
} from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { db, storage } from "./config";
import type { SessionResource, SessionResourceType } from "../../types/sessionResource";

export interface ResourceAuthor {
  uid: string;
  name: string;
  role: string;
}

interface AddSessionResourceParams {
  bookingId: string;
  userId: string;
  counsellorId: string;
  campusId?: string;
  type: SessionResourceType;
  title: string;
  audioUrl?: string;
  fileName?: string;
  url?: string;
  addedBy: ResourceAuthor;
}

function mapResource(id: string, data: Record<string, unknown>): SessionResource {
  return { id, ...data } as unknown as SessionResource;
}

export function newSessionResourceId(): string {
  return doc(collection(db, "session_resources")).id;
}

export async function uploadSessionMusic(
  authorUid: string,
  bookingId: string,
  resourceId: string,
  file: File,
): Promise<string> {
  const fileRef = ref(storage, `session-resources/${authorUid}/${bookingId}/${resourceId}/track`);
  await uploadBytes(fileRef, file);
  return getDownloadURL(fileRef);
}

export async function saveSessionResource(
  resourceId: string,
  params: AddSessionResourceParams,
): Promise<void> {
  await setDoc(doc(db, "session_resources", resourceId), {
    ...params,
    createdAt: Date.now(),
  });
  // The student's "session_resource_added" notification is created by the
  // notifyOnSessionResourceAdded Cloud Function when this document is written.
}

export async function removeSessionResource(resourceId: string): Promise<void> {
  await deleteDoc(doc(db, "session_resources", resourceId));
}

export function subscribeSessionResources(
  bookingId: string,
  callback: (resources: SessionResource[]) => void,
): () => void {
  const q = query(collection(db, "session_resources"), where("bookingId", "==", bookingId));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: SessionResource[] = snapshot.docs.map((d) => mapResource(d.id, d.data()));
      list.sort((a, b) => a.createdAt - b.createdAt);
      callback(list);
    },
    (error) => {
      console.error("Session resources subscription failed:", error);
    },
  );
}