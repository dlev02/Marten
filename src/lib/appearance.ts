export type AppFont = "folio" | "system";
export type CategoryIconStyle = "illustrated" | "system";

export function readCategoryIconStyle(): CategoryIconStyle {
  try {
    return localStorage.getItem("marten-category-icons") === "system"
      ? "system"
      : "illustrated";
  } catch {
    return "illustrated";
  }
}

export function applyCategoryIconStyle(style: CategoryIconStyle) {
  document.documentElement.dataset.categoryIcons = style;
  try {
    localStorage.setItem("marten-category-icons", style);
  } catch {
    /* The choice still applies when storage is unavailable. */
  }
}

export function readFont(): AppFont {
  try {
    return localStorage.getItem("folio-font") === "system" ? "system" : "folio";
  } catch {
    return "folio";
  }
}

export function applyFont(font: AppFont) {
  document.documentElement.dataset.font = font;
  try {
    localStorage.setItem("folio-font", font);
  } catch {
    /* The choice still applies when storage is unavailable. */
  }
}
