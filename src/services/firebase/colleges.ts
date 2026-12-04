import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, query, updateDoc, where } from "firebase/firestore";
import { db } from "./config";
import type { College } from "../../types/college";

const collegesCollection = collection(db, "colleges");

export async function listColleges(campusId: string): Promise<College[]> {
  const q = query(collegesCollection, where("campusId", "==", campusId));
  const snapshot = await getDocs(q);
  return snapshot.docs
    .map((d) => ({ id: d.id, ...d.data() }) as College)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function createCollege(campusId: string, name: string): Promise<string> {
  const docRef = await addDoc(collegesCollection, { campusId, name, createdAt: Date.now() });
  return docRef.id;
}

export async function getCollege(id: string): Promise<College | null> {
  const snap = await getDoc(doc(db, "colleges", id));
  return snap.exists() ? ({ id: snap.id, ...snap.data() } as College) : null;
}

/** Colleges this staff member has been assigned to serve (Primary / Secondary /
    additional, set in Edit college) — independent of the college on their own login. */
export async function listCollegeIdsAssignedTo(uid: string): Promise<string[]> {
  const snapshot = await getDocs(query(collegesCollection, where("assignedStaffIds", "array-contains", uid)));
  return snapshot.docs.map((d) => d.id);
}

export async function updateCollege(id: string, name: string, assignedStaffIds: string[]): Promise<void> {
  await updateDoc(doc(db, "colleges", id), { name, assignedStaffIds });
}

export async function deleteCollege(id: string): Promise<void> {
  await deleteDoc(doc(db, "colleges", id));
}
