export interface Policy {
  breakIntervalMinutes: number;
  enforceScreenLock: number;
  activeHoursStart: string;
  activeHoursEnd: string;
}

export interface Employee {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  avatarUrl?: string | null;
  lastSeen: string | null;
  clockInTime: string | null;
  clockOutTime: string | null;
  todaySeconds?: number;
  isStale?: boolean;
}

export interface TrendPoint {
  date: string;
  hours: number;
}

export interface AppUsage {
  name: string;
  durationMinutes: number;
}

export interface Metrics {
  company: { id: string; name: string; policy: Policy | null };
  summary: {
    totalEmployees: number;
    activeNow: number;
    awayNow: number;
    offlineNow: number;
    totalWorkHoursToday: number;
    totalBreakCount: number;
    reportingAgents: number;
    staleAgents: number;
    lockedEvents: number;
  };
  weeklyTrend: TrendPoint[];
  employees: Employee[];
  topApps: AppUsage[];
}

export interface SyncedSession {
  id: string;
  date: string | null;
  startTime: string | null;
  endTime: string | null;
  totalSeconds: number;
  status: string | null;
  type: string | null;
}

export interface TimelineEvent {
  eventType: string | null;
  reason: string | null;
  timestamp: string | null;
}

export interface MeMetrics {
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
    status: string;
    lastSeen: string | null;
    avatarUrl: string | null;
  };
  company: { id: string; name: string; policy: Policy | null } | null;
  today: {
    date: string;
    totalSeconds: number;
    manualSeconds: number;
    automaticSeconds: number;
    breakCount: number;
    firstActivity: string | null;
    lastActivity: string | null;
  };
  week: { totalSeconds: number; trend: TrendPoint[] };
  topApps: AppUsage[];
  recentSessions: SyncedSession[];
  timeline: TimelineEvent[];
}

export interface PolicyResponse {
  break_interval_minutes: number;
  enforce_screen_lock: number;
  active_hours_start: string;
  active_hours_end: string;
  office_wifi_ssid: string | null;
  office_latitude: number | null;
  office_longitude: number | null;
  office_geofence_radius: number | null;
}

export interface Profile {
  id: string;
  email: string;
  name: string;
  role: string;
  status: string;
  avatarUrl: string | null;
  companyId: string;
  company: {
    id: string;
    name: string;
    officeWifiSsid: string | null;
    officeLatitude: number | null;
    officeLongitude: number | null;
    officeGeofenceRadius: number | null;
  } | null;
  lastSeen: string | null;
  createdAt: string;
}
