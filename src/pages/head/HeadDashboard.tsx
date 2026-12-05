import { useRef, useState } from "react";
import { useAuth } from "../../hooks/useAuth";import { AppShell } from "../../components/layout/AppShell";
import type { UserProfile } from "../../types/user";

function hasHeadDuties(profile: UserProfile | null): boolean {
  // User is considered a Head if they have headCampusIds assigned,
  // OR if their role is explicitly "head".
  if (!profile) return false;
  if (profile.role === "head") return true;
  return (profile.headCampusIds ?? []).length > 0;
}
import { ProfileSection } from "../../components/layout/ProfileSection";
import { Button } from "../../components/common/Button";
import { BookingRequestsSection } from "../counsellor/BookingRequestsSection";
import { CounsellorFeedbackSection } from "../counsellor/CounsellorFeedbackSection";
import { SsiCollegeResultsSection } from "../../components/ssi/SsiCollegeResultsSection";
import { TeamManagementSection } from "./TeamManagementSection";
import { EventsProgramsSection } from "./EventsProgramsSection";
import { EmergencyAlertsSection } from "../../components/emergency/EmergencyAlertsSection";
import { TransferRequestsSection } from "./TransferRequestsSection";
import { CommunitySection } from "../user/community/CommunitySection";
import { TeamChatSection } from "../../components/chat/TeamChatSection";
import { CounsellorWorksheetSection } from "../../components/worksheets/CounsellorWorksheetSection";
import { TeamWorkloadSection } from "../../components/workload/TeamWorkloadSection";
import { TeamMonthlyReportsSection } from "./TeamMonthlyReportsSection";
import { FlashQASection } from "./FlashQASection";
import { GamesSection } from "../user/games/GamesSection";
import type { GamesSectionHandle } from "../user/games/GamesSection";
import { JournalSection } from "../user/journal/JournalSection";
import { AttendanceManagementSection } from "../../components/attendance/AttendanceManagementSection";
import { HeadCommandCentre } from "./HeadCommandCentre";
import { SessionReportsSection } from "./SessionReportsSection";
import { ReportDownloadsSection, type ReportKind } from "./ReportDownloadsSection";
import { AcademicYearsSection } from "./AcademicYearsSection";
import { CampusRankingsSection } from "../user/CampusRankingsSection";
import { LeaveManagementSection } from "../../components/leaves/LeaveManagementSection";
import { TrophyIcon } from "../../components/common/icons";
import type { Notification } from "../../types/notification";
import "../../styles/bento-grid.css";

const SECTIONS = [
  {
    id: "overview",
    label: "Home",
    icon: (
      <svg viewBox="0 0 24 24"><path d="M3 9.5L12 3l9 6.5V20a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V9.5z" /><path d="M9 21V12h6v9" /></svg>
    ),
  },
  {
    id: "requests",
    label: "Requests",
    icon: (
      <svg viewBox="0 0 24 24"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12" /><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></svg>
    ),
  },
  {
    id: "worksheets",
    label: "Counsellor Worksheet",
    icon: (
      <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /></svg>
    ),
  },
  {
    id: "ssi-results",
    label: "SSI Test Results",
    icon: (
      <svg viewBox="0 0 24 24"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" /><rect x="9" y="3" width="6" height="4" rx="1" /><line x1="9" y1="12" x2="15" y2="12" /><line x1="9" y1="16" x2="13" y2="16" /></svg>
    ),
  },
  {
    id: "team-management",
    label: "Team Management",
    icon: (
      <svg viewBox="0 0 24 24"><circle cx="9" cy="7" r="4" /><path d="M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /><path d="M21 21v-2a4 4 0 0 0-3-3.87" /></svg>
    ),
  },
  {
    id: "camera-locations",
    label: "Attendance",
    icon: (
      <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></svg>
    ),
  },
  {
    id: "session-reports",
    label: "Session Reports",
    icon: (
      <svg viewBox="0 0 24 24"><line x1="18" y1="20" x2="18" y2="10" /><line x1="12" y1="20" x2="12" y2="4" /><line x1="6" y1="20" x2="6" y2="14" /></svg>
    ),
  },
  {
    id: "report-downloads",
    label: "My Reports",
    icon: (
      <svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
    ),
  },
  {
    id: "academic-years",
    label: "Academic Years",
    icon: (
      <svg viewBox="0 0 24 24"><path d="M22 10L12 5 2 10l10 5 10-5z" /><path d="M6 12v5c0 1.5 3 3 6 3s6-1.5 6-3v-5" /></svg>
    ),
  },
  {
    id: "events",
    label: "Events & Programs",
    icon: (
      <svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2" ry="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></svg>
    ),
  },
  {
    id: "counsellor-monthly-reports",
    label: "Monthly Reports",
    icon: (
      <svg viewBox="0 0 24 24"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12" /></svg>
    ),
  },
  {
    id: "games",
    label: "Wellness Exercise",
    icon: (
      <svg viewBox="0 0 24 24"><path d="M18 8h1a4 4 0 0 1 0 8h-1" /><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z" /><line x1="6" y1="1" x2="6" y2="4" /><line x1="10" y1="1" x2="10" y2="4" /><line x1="14" y1="1" x2="14" y2="4" /></svg>
    ),
  },
  {
    id: "flash-qa",
    label: "Flash Q/A",
    icon: (
      <svg viewBox="0 0 24 24"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" /></svg>
    ),
  },
  {
    id: "journal",
    label: "My Diary",
    icon: (
      <svg viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></svg>
    ),
  },
  {
    id: "community",
    label: "Wellness Community",
    icon: (
      <svg viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
    ),
  },
  {
    id: "emergency",
    label: "Emergency Alerts",
    variant: "urgent" as const,
    icon: (
      <svg viewBox="0 0 24 24"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>
    ),
  },
  {
    id: "leaves",
    label: "Leaves",
    icon: (
      <svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2" ry="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /><path d="M8 14h.01" /><path d="M12 14h.01" /><path d="M16 14h.01" /><path d="M8 18h.01" /><path d="M12 18h.01" /></svg>
    ),
  },
  {
    id: "campus-rankings",
    label: "Campus Rankings",
    icon: <TrophyIcon />,
  },
];

export function HeadDashboard() {
  const { profile } = useAuth();
  const headHasDuties = hasHeadDuties(profile);
  const [activeSection, setActiveSection] = useState("overview");
  const [reportDownloadsInitialKind, setReportDownloadsInitialKind] = useState<ReportKind>("monthly");
  const [showImport, setShowImport] = useState(false);
  const [showAddSession, setShowAddSession] = useState(false);
  // True while a client's profile is open inside Requests → Completed; the header's
  // Add Session / Import Sessions buttons are hidden then.
  const [clientProfileOpen, setClientProfileOpen] = useState(false);
  const [pendingBookingId, setPendingBookingId] = useState<string | undefined>();
  const [chatBookingId, setChatBookingId] = useState<string | undefined>();
  const gamesRef = useRef<GamesSectionHandle>(null);
  const [gameOpen, setGameOpen] = useState(false);

  function handleNotificationClick(notification: Notification) {
    if (notification.type === "emergency_sos" || notification.type === "emergency_sos_claimed") {
      setActiveSection("emergency");
      return;
    }
    if (notification.type === "feedback_submitted") {
      setActiveSection("feedback");
      return;
    }
    if (notification.type === "transfer_requested") {
      setActiveSection("transfer-requests");
      return;
    }
    if (notification.type === "journal_entry_shared") {
      setActiveSection("journal");
      return;
    }
    if (notification.type === "monthly_report_uploaded") {
      if (notification.reportKind === "consolidated") {
        setReportDownloadsInitialKind("consolidated");
        setActiveSection("report-downloads");
      } else {
        setActiveSection("counsellor-monthly-reports");
      }
      return;
    }
    if (notification.type === "team_chat_message") {
      setActiveSection("team-chat");
      return;
    }
    if (notification.type === "chat_message") {
      setChatBookingId(notification.bookingId);
    }
    setPendingBookingId(notification.bookingId);
    setActiveSection("requests");
  }

  const titleBySection: Record<string, string> = {
    profile: "Profile",
    requests: "Booking Requests",
    feedback: "My Feedback",
    "team-chat": "Team Chat",
    worksheets: "Counsellor Worksheet",
    "team-workload": "Team Workload",
    "ssi-results": "SSI Test Results",
    "team-management": "Team Management",
    "camera-locations": "Attendance",
    "session-reports": "Session Reports",
    "report-downloads": "My Reports",
    "academic-years": "Academic Years",
    events: "Events & Programs",
    "transfer-requests": "Transfer Requests",
    "counsellor-monthly-reports": "Monthly Reports",
    games: "Wellness Exercise",
    "flash-qa": "Flash Q/A",
    journal: "My Diary",
    community: "Wellness Community",
    emergency: "Emergency Alerts",
    leaves: "Leave Management",
    "campus-rankings": "Campus Rankings",
  };
  const title = activeSection === "overview" ? "" : (titleBySection[activeSection] ?? "");

  return (
    <AppShell
      title={title}
      titleLeadingAction={
        activeSection === "games" && gameOpen ? (
          <button
            type="button"
            className="app-shell__title-back"
            aria-label="Back to Wellness Exercises"
            title="Back to Wellness Exercises"
            onClick={() => gamesRef.current?.goBack()}
          >
            ←
          </button>
        ) : undefined
      }
      headerAction={
        activeSection === "requests" && !clientProfileOpen ? (
          <>
            <Button type="button" variant="outlined" onClick={() => setShowAddSession(true)}>
              Add Session
            </Button>
            <Button type="button" variant="outlined" onClick={() => setShowImport(true)}>
              Import Sessions
            </Button>
          </>
        ) : undefined
      }
      sections={SECTIONS}
      activeSection={activeSection}
      onSelectSection={(sectionId) => {
        if (sectionId === "report-downloads") setReportDownloadsInitialKind("monthly");
        setActiveSection(sectionId);
      }}
      onNotificationClick={handleNotificationClick}
    >
      {activeSection === "profile" && (
        <ProfileSection onOpenFeedback={() => setActiveSection("feedback")} />
      )}
      {activeSection === "requests" && (
        <BookingRequestsSection
          importOpen={showImport}
          onImportClose={() => setShowImport(false)}
          addSessionOpen={showAddSession}
          onAddSessionClose={() => setShowAddSession(false)}
          onClientProfileChange={setClientProfileOpen}
          initialSelectedId={pendingBookingId}
          autoOpenChatBookingId={chatBookingId}
          onChatAutoOpenConsumed={() => setChatBookingId(undefined)}
        />
      )}
      {activeSection === "feedback" && <CounsellorFeedbackSection />}
      {activeSection === "team-chat" && <TeamChatSection />}
      {activeSection === "worksheets" && <CounsellorWorksheetSection />}
      {activeSection === "team-workload" && <TeamWorkloadSection />}
      {activeSection === "ssi-results" && <SsiCollegeResultsSection />}
      {activeSection === "team-management" && (
        <TeamManagementSection
          onOpenTransferRequests={() => setActiveSection("transfer-requests")}
          onOpenTeamChat={() => setActiveSection("team-chat")}
          onOpenTeamWorkload={() => setActiveSection("team-workload")}
        />
      )}
      {activeSection === "camera-locations" && <AttendanceManagementSection />}
      {activeSection === "session-reports" && <SessionReportsSection />}
      {activeSection === "report-downloads" && (
        <ReportDownloadsSection
          key={reportDownloadsInitialKind}
          initialKind={reportDownloadsInitialKind}
        />
      )}
      {activeSection === "academic-years" && <AcademicYearsSection />}
      {activeSection === "events" && <EventsProgramsSection />}
      {activeSection === "transfer-requests" && <TransferRequestsSection />}
      {activeSection === "counsellor-monthly-reports" && <TeamMonthlyReportsSection />}
      {activeSection === "games" && <GamesSection ref={gamesRef} onActiveChange={setGameOpen} />}
      {activeSection === "flash-qa" && <FlashQASection />}
      {activeSection === "journal" && <JournalSection />}
      {activeSection === "community" && <CommunitySection />}
      {activeSection === "emergency" && <EmergencyAlertsSection />}
      {activeSection === "leaves" && <LeaveManagementSection isHeadView={headHasDuties} />}
      {activeSection === "campus-rankings" && <CampusRankingsSection />}
      {activeSection === "overview" && <HeadCommandCentre onNavigate={setActiveSection} />}
    </AppShell>
  );
}
