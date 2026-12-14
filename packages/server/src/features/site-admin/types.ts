export interface AdminSettingsUser {
  id: number;
  username: string;
  hasEditorRole?: boolean;
  isStaff?: boolean;
}

export interface AdminBanner {
  id: number;
  title: string;
  contentHtml: string;
  bannerType: string;
  position: string;
  isActive: boolean;
  order: number;
  createdDate: string;
  updatedDate: string;
  createdBy: string | null;
}
