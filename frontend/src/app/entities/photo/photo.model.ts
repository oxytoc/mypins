export interface Photo {
  id: string;
  galleryId: string;
  gallerySlug: string;
  originalUrl: string;
  thumbUrl: string;
  width: number | null;
  height: number | null;
  createdAt: string;
}

export interface PhotoFeedResponse {
  items: Photo[];
  nextCursor: string | null;
}
