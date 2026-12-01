/** Bundled, freely licensed photos for staff View As sample data and the local partner fixture. */
export const DEMO_VEHICLE_PHOTOS = {
  camrySeSilver: "/demo-vehicles/2022-toyota-camry-se-silver.webp",
  accordWhite: "/demo-vehicles/2020-honda-accord-white.webp",
  sonata: "/demo-vehicles/2021-hyundai-sonata.webp",
  fusionSeWhite: "/demo-vehicles/2013-ford-fusion-se-white.webp",
} as const;

/** Fake id of the Demo Partner Sonata submission in buildDemoPartner. */
export const DEMO_SONATA_SUBMISSION_ID = "00000000-0000-4000-8000-0000000e1021";

export function demoSubmissionPhotoUrl(submissionId: string): string | null {
  return submissionId === DEMO_SONATA_SUBMISSION_ID ? DEMO_VEHICLE_PHOTOS.sonata : null;
}
