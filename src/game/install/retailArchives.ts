import type { GameId } from './installLayers';

export interface RetailArchiveNames {
  root: readonly string[];
  apt: readonly string[];
  languagePatches: readonly string[];
}

const SHARED_APT = [
  'AptLevel0.big', 'Background.big', 'BannerUI.big', 'CahAppearance.big', 'CahClass.big',
  'CahManager.big', 'CahPowers.big', 'CampaignMenu.big', 'Connections.big', 'CreateAHero.big',
  'DisconnectScreen.big', 'GadgetColorPicker.big', 'GadgetTimer.big', 'GameWindowGadgets.big',
  'GuiFX.big', 'InGameChat.big', 'InGameHelpBox.big', 'InGameHeroSelect.big',
  'InGameNotificationBox.big', 'InGamePlanningMode.big', 'InGameRadialMenuStage.big',
  'InGameSideCommandBar.big', 'InGameSpellBook.big', 'LanLobby.big', 'LanOpenPlay.big',
  'LanStrategic.big', 'LivingWorldUI.big', 'LoadScreen.big', 'MainMenu.big', 'MenuExport.big',
  'MenuFrameAndBg.big', 'Messenger.big', 'MpGameSetup.big', 'Objectives.big', 'OnlineHome.big',
  'OnlineLogin.big', 'OnlineOpenPlay.big', 'OnlineQuickMatch.big', 'OnlineShell.big',
  'OnlineStrategic.big', 'Options.big', 'Palantir.big', 'PalantirExport.big', 'PlayerTribute.big',
  'QuitMenu.big', 'SaveLoad.big', 'SideCommandBar.big', 'Skirmish.big', 'SkirmishOpenPlay.big',
  'SkirmishStrategic.big', 'SpellStore.big', 'Stats.big', 'StrategicArmyUnitSwapper.big',
  'StrategicBattlePrompt.big', 'StrategicBattlePromptArmyPanel.big',
  'StrategicBattlePromptPlayerPage.big', 'StrategicChecklist.big', 'StrategicConflictResults.big',
  'StrategicDetailsArmies.big', 'StrategicDetailsArmyRetinue.big', 'StrategicDetailsBuildQueue.big',
  'StrategicDetailsRegion.big', 'StrategicDetailsStructures.big', 'StrategicDetailsTerritory.big',
  'StrategicDetailsTray.big', 'StrategicDynamicAutoResolve.big', 'StrategicEndTurnButton.big',
  'StrategicHUD.big', 'StrategicNextTurnInd.big', 'StrategicPalantir.big',
  'StrategicPlayerStatus.big', 'StrategicRegionAward.big', 'StrategicStats.big',
  'StrategicVeterancy.big', 'Timeline.big', 'VerticalScrollBar.big', 'libInGameImagesMain.big',
  'libInGameUI.big', 'libProgressBar.big',
];

const SHARED_ROOT = [
  'AmbientStreams.big', 'Audio.big', 'Bases.big', 'Data1.big', 'INI.big', 'Libraries.big',
  'lotrsec.big', 'Maps.big', 'Music.big', 'Shaders.big', 'Terrain.big', 'Textures0.big',
  'Textures1.big', 'Textures2.big', 'Textures3.big', 'Textures4.big', 'W3D.big', 'Window.big',
];

export const RETAIL_ARCHIVES: Readonly<Record<GameId, RetailArchiveNames>> = {
  bfme2: {
    root: [...SHARED_ROOT, '_patch101.big', '_patch103.big'],
    apt: [
      ...SHARED_APT,
      'CampaignReview.big',
      'GuiTest.big',
      'OnlineProfile.big',
      'PlayerStatus.big',
      'ScoreScreen.big',
    ],
    languagePatches: ['102', '103', '105'],
  },
  rotwk: {
    root: [...SHARED_ROOT, 'data2.big', '_patch201.big'],
    apt: [...SHARED_APT, 'CahNewFeatures.big', 'libSnow.big'],
    languagePatches: ['201'],
  },
};

export const RETAIL_LANGUAGES = [
  'chinese',
  'chinese_s',
  'chinese_t',
  'dutch',
  'english',
  'french',
  'german',
  'italian',
  'norwegian',
  'polish',
  'russian',
  'spanish',
  'swedish',
  'thai',
];
