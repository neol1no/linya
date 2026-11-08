/** What every renderer reads. Times are in ms from the start of the song. */
export type Word = { text: string; start: number; end: number };
export type Line = {
  start: number;
  end: number;
  text: string;
  words: Word[];
  instrumental?: boolean;
  background?: boolean;
};
export type SyncLevel = "plain" | "line" | "word";
export type Lyrics = {
  lines: Line[];
  /** "line" means the word timing was estimated. */
  syncLevel: SyncLevel;
  source: string;
  instrumental?: boolean;
};

export type Query = { title: string; artist: string; album: string; durationMs: number };

/** What one provider found. Synced text is any format `@braccato/parsers` reads; `format` skips detection. */
export type Found = { source: string; synced?: string; format?: "qrc"; plain?: string; instrumental?: boolean };

export interface Provider {
  name: string;
  find(q: Query, signal: AbortSignal): Promise<Found | null>;
}
