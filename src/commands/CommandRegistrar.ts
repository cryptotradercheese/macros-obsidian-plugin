import { Notice } from 'obsidian';
import MacrosPlugin from '../main';
import { FoodEntrySelectionModal } from '../ui';
import { LiveFoodSearchModal } from '../ui/live-search/LiveSearchModal';
import { ManualFoodEntryModal } from '../ui/modals/ManualFoodEntryModal';
import { t } from '../lang/I18nManager';

/**
 * CommandManager
 * -------------
 * Registers all commands for the Macros plugin.
 */
export function registerCommands(plugin: MacrosPlugin): void {
  const safeSaveFood = (
    food: Parameters<ReturnType<typeof plugin.dataManager.createFoodItemCallback>>[0]
  ) => {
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
  };

  // Command: Force reload macros (always available)
  plugin.addCommand({
    id: 'force-reload',
    name: t('commands.forceReload'),
    callback: async () => {
      new Notice(t('notifications.reloadInProgress'));
      const ok = await plugin.forceCompleteReload();
      new Notice(ok ? t('notifications.reloadComplete') : t('errors.unknownError'));
    },
  });

  // Command: Add food item (search or manual entry)
  plugin.addCommand({
    id: 'add-food-item',
    name: t('commands.addFood'),
    callback: () => {
      try {
        new FoodEntrySelectionModal(plugin.app, plugin, safeSaveFood).open();
      } catch (error) {
        plugin.logger.error('Error opening food entry selection:', error);
        new Notice(t('errors.unknownError'));
      }
    },
  });

  // Command: Direct access to Live Search modal (API search)
  plugin.addCommand({
    id: 'open-live-search',
    name: `${t('food.entry.liveSearch')} (${t('food.search.title')})`,
    callback: () => {
      try {
        const fallbackKey = plugin.settings.fatSecretApiKey || '';
        const fallbackSecret = plugin.settings.fatSecretApiSecret || '';

        new LiveFoodSearchModal(
          plugin.app,
          fallbackKey,
          fallbackSecret,
          safeSaveFood,
          plugin
        ).open();
      } catch (error) {
        plugin.logger.error('Error opening live search modal:', error);
        new Notice(t('errors.apiConnectionFailed'));
      }
    },
  });

  // Command: Direct access to Manual Entry modal
  plugin.addCommand({
    id: 'open-manual-entry',
    name: t('food.manual.title'),
    callback: () => {
      try {
        new ManualFoodEntryModal(plugin.app, plugin, safeSaveFood).open();
      } catch (error) {
        plugin.logger.error('Error opening manual entry modal:', error);
        new Notice(t('errors.unknownError'));
      }
    },
  });

  // Command: Toggle debug mode (dynamically available whenever developer mode is enabled)
  plugin.addCommand({
    id: 'toggle-debug-mode',
    name: t('commands.toggleDebug'),
    checkCallback: (checking: boolean) => {
      if (!plugin.settings.developerModeEnabled) {
        return false;
      }
      if (!checking) {
        const isCurrentlyEnabled = plugin.logger.getDebugMode();
        plugin.logger.setDebugMode(!isCurrentlyEnabled);
        new Notice(
          plugin.logger.getDebugMode()
            ? t('notifications.debugEnabled')
            : t('notifications.debugDisabled')
        );
      }
      return true;
    },
  });

  plugin.logger.debug('Commands registered');
}
