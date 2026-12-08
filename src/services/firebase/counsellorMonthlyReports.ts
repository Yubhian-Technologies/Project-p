import {
  collection,
  addDoc,
  getDocs,
  doc,
  deleteDoc,
  updateDoc,
  query,
  where,
  serverTimestamp,
  deleteField,
} from "firebase/firestore";
import { ref, uploadBytes, getDownloadURL, deleteObject } from "firebase/storage";
import { db, storage } from "./config";
import { listUsersByRole } from "./firestore";
import { listColleges } from "./colleges";
import type { UserProfile } from "../../types/user";
import { attachmentMetadata } from "../../utils/attachmentMetadata";

export type MonthlyStaffReportStatus = "pending" | "verified";

export type MonthlyReportAuthorRole = "counsellor" | "head";
export type MonthlyReportRecipientRole =
  | MonthlyReportAuthorRole
  | "principal"
  | "vice-principal"
  | "administration"
  | "management"
  | "admin";

export const MONTHLY_REPORT_RECIPIENT_LABELS: Record<MonthlyReportRecipientRole, string> = {
  counsellor: "Counsellor",
  head: "Head",
  principal: "Principal",
  "vice-principal": "Vice Principal",
  administration: "Administration",
  management: "Management",
  admin: "Admin",
};

function recipientRoleOf(designation: string | undefined): MonthlyReportRecipientRole {
  return designation === "principal" ||
    designation === "vice-principal" ||
    designation === "administration" ||
    designation === "management"
    ? designation
    : "admin";
}

export interface MonthlyReportRecipient {
  uid: string;
  name: string;
  role: MonthlyReportRecipientRole;
  defaultSelected: boolean;
}

export interface MonthlyReportScope {
  campusId: string;
  collegeId: string;
}

export interface MonthlyStaffReport {
  id: string;
  title: string;
  month: number; // 1–12
  year: number;
  uploadedBy: string; // displayName or email of the staff member
  uploadedByUid: string;
  uploadedByRole: MonthlyReportAuthorRole;
  campusId: string;
  collegeId: string;
  recipientUids: string[];
  /** "consolidated" for a Head's campus-wide report; absent for a personal monthly report. */
  reportKind?: "consolidated";
  downloadURL: string;
  storagePath: string;
  fileName: string;
  uploadedAt: string; // ISO string
  status: MonthlyStaffReportStatus;
  // populated once the Head verifies it
  verifiedBy?: string;
  verifiedByUid?: string;
  verifiedAt?: string;
  headNotes?: string;
}

const COLLECTION = "counsellorMonthlyReports";

/** Recipients: the campus Head(s) (for a counsellor's report) and the college's own
    reporting chain (Principal / Vice Principal / admins set up to receive it). A Head
    oversees the whole campus, so they're offered for every college on it — their
    login's own college field is just one college and must not decide this. */
export async function listMonthlyReportRecipients(
  campusId: string,
  collegeId: string,
  authorRole: MonthlyReportAuthorRole,
  reportKind?: "consolidated",
): Promise<MonthlyReportRecipient[]> {
  const [headsRes, adminsRes] = await Promise.all([
    authorRole === "counsellor" && !reportKind ? listUsersByRole("head") : Promise.resolve({ users: [], lastDoc: null, hasMore: false }),
    listUsersByRole("admin"),
  ]);
  return buildMonthlyReportRecipients(headsRes.users ?? headsRes, adminsRes.users ?? adminsRes, campusId, collegeId, reportKind);
}

/** The recipient list for one college, from already-loaded Head and Admin profiles. */
export function buildMonthlyReportRecipients(
  heads: UserProfile[],
  admins: UserProfile[],
  campusId: string,
  collegeId: string,
  reportKind?: "consolidated",
): MonthlyReportRecipient[] {
  // A consolidated report is campus-wide: offered only to admins a Super Admin
  // enabled for this campus — never to Heads, Principals or Vice Principals.
  if (reportKind === "consolidated") {
    return admins
      .filter(
        (admin) =>
          admin.uid &&
          (admin.displayName || admin.email) &&
          admin.active !== false &&
          admin.adminAccess?.consolidatedReportCampusIds?.includes(campusId),
      )
      .map((admin) => ({
        uid: admin.uid,
        name: admin.displayName || admin.email,
        role: recipientRoleOf(admin.adminAccess?.designation),
        defaultSelected: false,
      }));
  }
  const headRecipients: MonthlyReportRecipient[] = heads
    .filter((head) => head.campusId === campusId && head.active !== false)
    .map((head) => ({
      uid: head.uid,
      name: head.displayName || head.email,
      role: "head",
      defaultSelected: true,
    }));
  const adminRecipients: MonthlyReportRecipient[] = admins
    .filter((admin) => {
      if (!admin.uid || !(admin.displayName || admin.email)) return false;
      const access = admin.adminAccess;
      // A Super Admin set this admin up to receive this college's reports.
      if (access?.reportCollegeIds?.includes(collegeId)) return true;
      // The college's own Principal / Vice Principal.
      return Boolean(
        (access?.designation === "principal" || access?.designation === "vice-principal") &&
          access.scope === "campuses" &&
          access.campusIds?.includes(campusId) &&
          access.collegeIds?.includes(collegeId),
      );
    })
    .map((admin) => ({
      uid: admin.uid,
      name: admin.displayName || admin.email,
      role: recipientRoleOf(admin.adminAccess?.designation),
      defaultSelected: false,
    }));

  return [...headRecipients, ...adminRecipients];
}

/** Upload a staff monthly report and notify only its explicitly selected same-college recipients. */
export async function submitMonthlyStaffReport(
  file: File,
  title: string,
  month: number,
  year: number,
  uploadedBy: string,
  uploadedByUid: string,
  uploadedByRole: MonthlyReportAuthorRole,
  campusId: string,
  collegeId: string,
  recipientUids: string[],
  onProgress?: (pct: number) => void,
  reportKind?: "consolidated",
): Promise<MonthlyStaffReport> {
  const recipients = await listMonthlyReportRecipients(campusId, collegeId, uploadedByRole, reportKind);
  const selectedRecipientUids = [...new Set(recipientUids)];
  if (
    selectedRecipientUids.length === 0 ||
    selectedRecipientUids.some((uid) => !recipients.some((recipient) => recipient.uid === uid))
  ) {
    throw new Error("Choose at least one recipient assigned to your college.");
  }

  const existingReports = (await listMonthlyStaffReportsForUser(uploadedByUid)).filter(
    (report) =>
      report.uploadedByRole === uploadedByRole &&
      report.reportKind === reportKind &&
      report.campusId === campusId &&
      report.collegeId === collegeId &&
      report.month === month &&
      report.year === year,
  );
  const existingReport = existingReports[0];
  const storagePath = `counsellor-monthly-reports/${uploadedByUid}/${year}/${String(month).padStart(2, "0")}/${Date.now()}_${file.name}`;
  const storageRef = ref(storage, storagePath);

  onProgress?.(0);
  const customMetadata = Object.fromEntries(selectedRecipientUids.map((uid) => [uid, "true"]));
  await uploadBytes(storageRef, file, {
    ...attachmentMetadata(file.name),
    customMetadata: { ...customMetadata, authorUid: uploadedByUid },
  });
  onProgress?.(100);

  const downloadURL = await getDownloadURL(storageRef);

  const reportData = {
    title,
    month,
    year,
    uploadedBy,
    uploadedByUid,
    uploadedByRole,
    campusId,
    collegeId,
    recipientUids: selectedRecipientUids,
    ...(reportKind ? { reportKind } : {}),
    downloadURL,
    storagePath,
    fileName: file.name,
    uploadedAt: serverTimestamp(),
    status: "pending",
  };
  let reportId = existingReport?.id ?? "";
  try {
    if (existingReport) {
      await updateDoc(doc(db, COLLECTION, existingReport.id), {
        ...reportData,
        verifiedBy: deleteField(),
        verifiedByUid: deleteField(),
        verifiedAt: deleteField(),
        headNotes: deleteField(),
      });
    } else {
      const docRef = await addDoc(collection(db, COLLECTION), reportData);
      reportId = docRef.id;
    }
  } catch (error) {
    try {
      await deleteObject(storageRef);
    } catch (cleanupError) {
      console.error("Failed to remove an unshared replacement monthly report file:", cleanupError);
    }
    throw error;
  }

  for (const duplicate of existingReports.slice(1)) {
    await deleteDoc(doc(db, COLLECTION, duplicate.id));
  }

  for (const oldReport of existingReports) {
    if (oldReport.storagePath !== storagePath) {
      try {
        await deleteObject(ref(storage, oldReport.storagePath));
      } catch (error) {
        console.error("The monthly report was replaced, but a previous file could not be removed:", error);
        throw new Error("The monthly report was shared, but a previous file could not be removed. Contact support.");
      }
    }
  }

  return {
    id: reportId,
    title,
    month,
    year,
    uploadedBy,
    uploadedByUid,
    uploadedByRole,
    campusId,
    collegeId,
    recipientUids: selectedRecipientUids,
    reportKind,
    downloadURL,
    storagePath,
    fileName: file.name,
    uploadedAt: new Date().toISOString(),
    status: "pending",
  };
}

/** Head verifies a counsellor's report, optionally with notes. */
export async function verifyCounsellorMonthlyReport(
  id: string,
  verifiedBy: string,
  verifiedByUid: string,
  headNotes: string,
): Promise<void> {
  await updateDoc(doc(db, COLLECTION, id), {
    status: "verified",
    verifiedBy,
    verifiedByUid,
    headNotes,
    verifiedAt: serverTimestamp(),
  });
}

function sortByUploadedAtDesc(reports: MonthlyStaffReport[]): MonthlyStaffReport[] {
  return reports.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
}

/** The author's own submission history (client-sorted so no composite index is required). */
export async function listMonthlyStaffReportsForUser(uid: string): Promise<MonthlyStaffReport[]> {
  const q = query(collection(db, COLLECTION), where("uploadedByUid", "==", uid));
  const snap = await getDocs(q);
  return sortByUploadedAtDesc(snap.docs.map((d) => docToReport(d.id, d.data())));
}

/** Reports shared with a campus Head: from every college on the campus (they oversee
    all of it, not only the college on their own login), plus their own. */
export async function listMonthlyStaffReportsForCampusHead(
  uid: string,
  campusId: string,
): Promise<MonthlyStaffReport[]> {
  const colleges = await listColleges(campusId);
  return listMonthlyStaffReportsForRecipient(
    uid,
    colleges.map((c) => ({ campusId, collegeId: c.id })),
  );
}

/** Reports explicitly shared with this user, plus their own submissions. */
export async function listMonthlyStaffReportsForRecipient(
  uid: string,
  scopes: MonthlyReportScope[],
): Promise<MonthlyStaffReport[]> {
  const reports = collection(db, COLLECTION);
  const uniqueScopes = [...new Map(scopes.map((scope) => [`${scope.campusId}:${scope.collegeId}`, scope])).values()];
  const snapshots = await Promise.all(
    uniqueScopes.flatMap(({ campusId, collegeId }) => [
      getDocs(
        query(
          reports,
          where("campusId", "==", campusId),
          where("collegeId", "==", collegeId),
          where("recipientUids", "array-contains", uid),
        ),
      ),
      getDocs(
        query(
          reports,
          where("campusId", "==", campusId),
          where("collegeId", "==", collegeId),
          where("uploadedByUid", "==", uid),
        ),
      ),
    ]),
  );
  const byId = new Map<string, MonthlyStaffReport>();
  for (const snapshot of snapshots) {
    snapshot.docs.forEach((d) => byId.set(d.id, docToReport(d.id, d.data())));
  }
  return sortByUploadedAtDesc([...byId.values()]);
}

/** Consolidated reports addressed to this admin for the campuses they were enabled for
    (adminAccess.consolidatedReportCampusIds). One query per campus so the read rule can
    be proven from the query. */
export async function listConsolidatedReportsForRecipient(
  uid: string,
  campusIds: string[],
): Promise<MonthlyStaffReport[]> {
  const reports = collection(db, COLLECTION);
  const snapshots = await Promise.all(
    [...new Set(campusIds)].map((campusId) =>
      getDocs(
        query(
          reports,
          where("campusId", "==", campusId),
          where("reportKind", "==", "consolidated"),
          where("recipientUids", "array-contains", uid),
        ),
      ),
    ),
  );
  const byId = new Map<string, MonthlyStaffReport>();
  for (const snapshot of snapshots) {
    snapshot.docs.forEach((d) => byId.set(d.id, docToReport(d.id, d.data())));
  }
  return sortByUploadedAtDesc([...byId.values()]);
}

/** Reports shared with this admin from the colleges they were set up to receive
    (adminAccess.reportCollegeIds). One query per college: Firestore can only
    prove the read rule for a query that pins collegeId to a single value. */
export async function listMonthlyStaffReportsForReportColleges(
  uid: string,
  collegeIds: string[],
): Promise<MonthlyStaffReport[]> {
  const reports = collection(db, COLLECTION);
  const snapshots = await Promise.all(
    [...new Set(collegeIds)].map((collegeId) =>
      getDocs(query(reports, where("collegeId", "==", collegeId), where("recipientUids", "array-contains", uid))),
    ),
  );
  const byId = new Map<string, MonthlyStaffReport>();
  for (const snapshot of snapshots) {
    snapshot.docs.forEach((d) => byId.set(d.id, docToReport(d.id, d.data())));
  }
  return sortByUploadedAtDesc([...byId.values()]);
}

function docToReport(id: string, data: Record<string, unknown>): MonthlyStaffReport {
  return {
    id,
    title: (data.title as string) ?? "",
    month: (data.month as number) ?? 1,
    year: (data.year as number) ?? new Date().getFullYear(),
    uploadedBy: (data.uploadedBy as string) ?? "",
    uploadedByUid: (data.uploadedByUid as string) ?? "",
    uploadedByRole: (data.uploadedByRole as MonthlyReportAuthorRole) ?? "counsellor",
    campusId: (data.campusId as string) ?? "",
    collegeId: (data.collegeId as string) ?? "",
    recipientUids: (data.recipientUids as string[]) ?? [],
    reportKind: data.reportKind === "consolidated" ? "consolidated" : undefined,
    downloadURL: (data.downloadURL as string) ?? "",
    storagePath: (data.storagePath as string) ?? "",
    fileName: (data.fileName as string) ?? "",
    uploadedAt:
      (data.uploadedAt as { toDate?: () => Date })?.toDate?.()?.toISOString?.() ??
      new Date().toISOString(),
    status: (data.status as MonthlyStaffReportStatus) ?? "pending",
    verifiedBy: (data.verifiedBy as string | undefined) ?? undefined,
    verifiedByUid: (data.verifiedByUid as string | undefined) ?? undefined,
    verifiedAt:
      (data.verifiedAt as { toDate?: () => Date } | undefined)?.toDate?.()?.toISOString?.() ?? undefined,
    headNotes: (data.headNotes as string | undefined) ?? undefined,
  };
}
