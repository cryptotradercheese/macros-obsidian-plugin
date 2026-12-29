/**
 * DOM utility functions for CSS property manipulation
 * and other DOM-related operations
 */
export class DOMUtils {
  /**
   * @param element The HTML element to modify
   * @param property The CSS property name (without -- prefix)
   * @param value The value to set
   */
  static setCSSProperty(element: HTMLElement, property: string, value: string): void {
    const cssVar = property.startsWith('--') ? property : `--${property}`;
    element.style.setProperty(cssVar, value);
  }

  /**
   * @param element The HTML element to modify
   * @param property The CSS property name (without -- prefix)
   */
  static removeCSSProperty(element: HTMLElement, property: string): void {
    const cssVar = property.startsWith('--') ? property : `--${property}`;
    element.style.removeProperty(cssVar);
  }
}
