(function () {
  'use strict';

  const CZ = (window.CZ = window.RF = window.CZ || {});

  /**
   * Steamworks & Desktop Wrapper Bridge
   * Seamlessly hooks into Electron/Tauri `window.steamworks` when packaged for Steam,
   * and falls back cleanly to local notifications & browser fullscreen in standalone web mode.
   */
  CZ.Steam = {
    isSteamAvailable() {
      return Boolean(window.steamworks && typeof window.steamworks === 'object');
    },

    unlockAchievement(achId) {
      if (!achId || !CZ.Storage) return false;
      const save = CZ.Storage.get();
      if (!Array.isArray(save.meta.achievements)) save.meta.achievements = [];
      if (save.meta.achievements.includes(achId)) return false;

      save.meta.achievements.push(achId);
      CZ.Storage.save();

      if (this.isSteamAvailable() && typeof window.steamworks.activateAchievement === 'function') {
        try {
          window.steamworks.activateAchievement(achId);
        } catch (_) {}
      }

      const def = (CZ.ACHIEVEMENTS || []).find((a) => a.id === achId);
      if (def && typeof CZ.notifyToast === 'function') {
        CZ.notifyToast(`🏆 解锁成就：${def.name}`, def.desc, 'achievement');
      }
      if (CZ.audio && CZ.audio.play) CZ.audio.play('achievement');
      return true;
    },

    syncCloudSave(slotIndex, rawJson) {
      if (this.isSteamAvailable() && typeof window.steamworks.writeCloudFile === 'function') {
        try {
          window.steamworks.writeCloudFile(`causeway_zero_slot_${slotIndex}.json`, rawJson);
        } catch (_) {}
      }
    },

    toggleFullscreen() {
      if (!document.fullscreenElement) {
        if (document.documentElement && document.documentElement.requestFullscreen) {
          document.documentElement.requestFullscreen().catch(() => {});
        }
      } else if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    },
  };
})();
