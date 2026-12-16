/** Safe RPC projections. The five independent axes must also work in combinations
 * created by organizer recovery. An opening is not evidence of playback. */
export type AdventureMode = 'live' | 'preview';
export type AdventureChapter =
  | 'white-rock'
  | 'head-spa'
  | 'granville'
  | 'art-gallery'
  | 'robson'
  | 'dinner';
type Stamp = { at: string; source: string };
type Choice = { id: string; text: string };
type Question = Choice & { options: Choice[]; correct?: string | null; explanation?: string };
export type AdventurePhoto = {
  id: string;
  slot: string;
  status: 'current' | 'pending';
  version: number;
  caption: string;
  request: string;
  committedAt: string | null;
};
export type AdventureVisit = {
  order: number;
  bonus: boolean;
  pin: { lat: number; lng: number; radiusM: number };
  location: Stamp | null;
  activity: 'not_started' | 'in_progress' | 'completed' | 'skipped';
  activityStamp: Stamp | null;
  video: Stamp | null;
  openedAt: string | null;
  completion: Stamp | null;
  canDone: boolean;
  canOpen: boolean;
  message?: string;
  responses?: Record<string, string>;
  questions?: Question[];
  prompts?: Choice[];
  photos?: AdventurePhoto[];
  original?: string;
  reveal?: { id: string; sender?: string; description?: string };
};
type Discovery = { run: string; mode: AdventureMode; organizer: boolean };
type Receipt = { version: number };
export type AdventureStatus =
  | { available: false }
  | (Discovery &
      Receipt & {
        available: true;
        event: string;
        revision: number;
        now: string;
        nextBoundary: string | null;
        beganAt: string | null;
        intro?: string;
        gpsBypass: boolean;
        dateBypass: boolean;
        scrapbook: boolean;
        chapters?: Partial<Record<AdventureChapter, AdventureVisit>>;
      });
type OverrideChanges = Partial<
  Record<
    AdventureChapter,
    {
      location?: true;
      activity?: 'completed' | 'skipped';
      video?: true;
      completion?: true;
    }
  >
> & { newPreview?: string; dateBypass?: true; gpsBypass?: true };
export type AdventureResults = {
  adventure_list: Discovery[];
  adventure_status: AdventureStatus;
  adventure_visit: Receipt;
  adventure_override: Receipt & { changes: OverrideChanges };
  adventure_prepare_photo: Receipt & {
    id: string;
    status: 'pending' | 'current' | 'retired' | 'expired';
    expiresAt: string;
  };
  adventure_asset: {
    path: string;
    mime: 'video/mp4' | 'image/jpeg';
    bytes: number;
    sha256: string;
  };
  adventure_commit_photo: Receipt & { id: string; committedAt: string };
  adventure_edit_photo: Receipt;
};
