/** Which page under reference/ tells about what is exported. What is missing here stops the build, and `npm test` looks for each on its page. */
export const PAGES: Record<string, string[]> = {
  character: [
    'Character', 'Options', 'LoadOptions', 'Model', 'Config', 'CharacterView', 'CharacterProfile', 'Activity', 'Motion', 'MotionInfo', 'Channel', 'Result',
    'Expression',
  ],
  appearance: [
    'AppearanceController', 'AppearancePreset', 'AppearancePresetV2', 'AppearanceStyle', 'Customization', 'CustomizationSlot', 'CustomizationMorph',
    'CustomizationMaterial', 'CustomizationPreset', 'listParts', 'PartInfo', 'PartCatalog',
  ],
  accessories: [
    'AccessoryController', 'AccessoryAssetOptions', 'AccessoryFit', 'AttachmentOptions', 'AttachmentSource', 'AccessoryEquipOptions', 'AttachmentInfo',
    'AttachmentTransition', 'FollowMode', 'AttachmentDynamics', 'MaterialOverride', 'MaterialOverrides', 'AccessoryCompatibility', 'CompatibilityStatus',
  ],
  behaviors: [
    'BehaviorController', 'BehaviorDefinition', 'BehaviorPatch', 'BehaviorAccessory', 'Posture', 'AnimationGroup', 'AnimationAction', 'AnimationName',
    'IdleBehavior', 'WeightedAnimationAction',
  ],
  interactions: ['InteractionController', 'Interaction', 'InteractionConfig', 'InteractionSettings'],
  session: [
    'createCharacterSession', 'CharacterSession', 'CharacterState', 'CharacterSource', 'SessionSnapshot', 'SessionPhase', 'SessionFailure', 'SessionStep',
  ],
  react: ['AmbitCharacter', 'AmbitCharacterProps'],
  'web-component': ['defineAmbitCharacter', 'AmbitCharacterElement', 'AmbitCharacterEventMap'],
  errors: ['RuntimeEvent', 'CharacterError', 'ErrorCode', 'WarningCode'],
  validate: ['validateAsset', 'ValidationOptions', 'ValidationReport', 'ValidationIssue', 'ValidationKind'],
  config: ['CharacterConfig', 'Binding', 'AnchorDefinition', 'Transform', 'Vector3', 'Quaternion'],
}

/** These have a page of their own, with a heading for each member. */
export const CLASSES = [
  'Character', 'AppearanceController', 'AccessoryController', 'BehaviorController', 'InteractionController', 'CharacterSession', 'AmbitCharacterElement',
]

const PAGE_OF = new Map(Object.entries(PAGES).flatMap(([page, names]) => names.map(name => [name, page] as const)))

/** From one page of the reference to another. */
export function linkTo(name: string): string | undefined {
  const page = PAGE_OF.get(name)
  return page && `../${page}/${CLASSES.includes(name) ? '' : `#${name.toLowerCase()}`}`
}
