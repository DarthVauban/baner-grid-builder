export interface InformationPageContent {
  name: string;
  pathname: string;
  template: 'article' | 'repair';
  bodyHtml: string;
  formId: string | null;
}

export interface InformationPage {
  id: string;
  revision: number;
  draft: InformationPageContent;
  published: InformationPageContent | null;
  updatedAt: string;
}

export interface InformationPageLibrary {
  pages: InformationPage[];
  forms: Array<{ id: string; name: string; status: 'draft' | 'published' | 'disabled' }>;
  storeDomain: string;
}
