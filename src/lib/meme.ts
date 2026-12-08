export type Difficulty = "easy" | "medium" | "hard";

export type MemeImage = {
  src: string;
  width: number;
  height: number;
};

export type Meme = {
  id: string;
  title: string;
  caption: string | null;
  howTo: string[];
  people: number | null;
  props: string[];
  difficulty: Difficulty | null;
  image: MemeImage;
  thumbnail: string;
};

export const DIFFICULTIES: readonly Difficulty[] = ["easy", "medium", "hard"];
