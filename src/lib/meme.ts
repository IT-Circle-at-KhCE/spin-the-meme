export type MemeImage = {
  src: string;
  width: number;
  height: number;
};

export type Meme = {
  id: string;
  title: string;
  caption: string | null;
  image: MemeImage;
  thumbnail: string;
};
