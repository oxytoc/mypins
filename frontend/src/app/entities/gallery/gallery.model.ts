export interface Gallery {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  isPrivate: boolean;
  hasPinCode: boolean;
  hasAccess: boolean;
  coverPhotoId: string | null;
  createdAt: string;
}

export interface GalleryCover {
  url: string;
  width: number | null;
  height: number | null;
}

/** Карточка публичной галереи на главной. */
export interface GalleryCard {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  cover: GalleryCover | null;
  createdAt: string;
}

export interface GalleryCardsResponse {
  items: GalleryCard[];
  nextCursor: string | null;
}

export interface CreateGalleryRequest {
  title: string;
  description?: string | null;
  isPrivate?: boolean;
  pinCode?: string | null;
}

export interface UpdateGalleryRequest {
  title?: string;
  description?: string | null;
  isPrivate?: boolean;
  pinCode?: string | null;
}
