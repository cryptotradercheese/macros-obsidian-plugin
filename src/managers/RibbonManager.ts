import MacrosPlugin from '../main';
import { FoodEntrySelectionModal } from '../ui';
import { Notice } from 'obsidian';
import { t } from '../lang/I18nManager';

/**
 * RibbonManager
 * ------------
 * Handles the setup of ribbon icons and their functionality.
 */
export function setupRibbon(plugin: MacrosPlugin): void {
  // Add ribbon icon for food entry (live search or manual entry)
  plugin.addRibbonIcon('apple', t('commands.addFood'), () => {
    try {
      // Open the selection modal that gives users the choice between live search and manual entry
      new FoodEntrySelectionModal(plugin.app, plugin, (food) => {
        void plugin.dataManager
          .createFoodItemCallback()(food)
          .catch((error: unknown) => {
            plugin.logger.error('Error saving food item:', error);
            new Notice(
              t('notifications.foodSaveError', {
                error:
                  error instanceof Error
                    ? error.message
                    : typeof error === 'string'
                      ? error
                      : t('errors.unknownError'),
              })
            );
          });
      }).open();
    } catch (error) {
      plugin.logger.error('Error opening food entry selection:', error);
      new Notice(t('errors.unknownError'));
    }
  });

  plugin.logger.debug('Ribbon icon added');
}
