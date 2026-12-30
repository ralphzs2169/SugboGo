import {
  MAX_LANDMARK_NOTE_LENGTH,
  cleanLandmarkNote,
} from "../utils/landmarkNote.utils";
import { isCebuCityBarangay } from "../utils/cebuCityBarangays";
import { z } from "zod";

import { MAX_SELECTED_LANDMARKS } from "../constants/registration/map.constants";
import { operatingHoursSchema } from "./operatingHours.schema";

const businessPhotoSchema = z.object({
  id: z.number().optional(),
  uri: z.string(),
  fileName: z.string().nullable().optional(),
  mimeType: z.string().nullable().optional(),
});

const documentMetadataSchema = z.object({
  fileName: z.string().nullable().optional(),
  mimeType: z.string().nullable().optional(),
});

const businessDocumentSchema = z.union([
  documentMetadataSchema.extend({ id: z.number() }),
  documentMetadataSchema.extend({
    id: z.undefined().optional(),
    uri: z.string().min(1),
  }),
]);

const verificationDocumentsSchema = z
  .object({
    businessRegistration: businessDocumentSchema.nullable(),

    authorizationDocument: businessDocumentSchema.nullable(),

    additionalDocuments: z
      .array(businessDocumentSchema)
      .max(5, "You can add up to 5 additional documents."),
  })
  .superRefine((documents, ctx) => {
    if (!documents.businessRegistration) {
      ctx.addIssue({
        code: "custom",
        path: ["businessRegistration"],
        message: "Business registration document is required.",
      });
    }
  });

export const merchantRegistrationSchema = z.object({
  businessName: z
    .string()
    .trim()
    .min(3, "Business name must be at least 3 characters."),

  businessCluster: z.string().min(1, "Business cluster is required."),

  businessCategory: z.string().min(1, "Business category is required."),

  businessDescription: z
    .string()
    .trim()
    .min(10, "Business description must be at least 10 characters."),

  contactNumber: z
    .string()
    .trim()
    .min(1, "Contact number is required.")
    .regex(/^(09\d{9}|\+639\d{9})$/, "Enter a valid Philippine mobile number."),

  specialtyTags: z
    .array(z.number())
    .length(3, "Please select exactly 3 specialty tags."),

  businessEmail: z
    .string()
    .trim()
    .min(1, "Business email is required.")
    .pipe(z.email("Please enter a valid email.")),

  website: z
    .url({
      message: "Please enter a valid website URL.",
    })
    .or(z.literal("")),

  representativeName: z
    .string()
    .trim()
    .min(2, "Representative name must be at least 2 characters."),

  representativeRole: z
    .enum(["", "owner", "manager", "authorized_representative", "other"], {
      message: "Please select your role.",
    })
    .refine((value) => value !== "", {
      message: "Please select your role.",
    }),

  // Business Location
  province: z.string().trim().min(2, "Province must be at least 2 characters."),

  city: z
    .string()
    .trim()
    .min(2, "City / Municipality must be at least 2 characters."),

  barangay: z
    .string()
    .trim()
    .refine(isCebuCityBarangay, "Select a valid Cebu City barangay."),

  streetAddress: z
    .string()
    .trim()
    .min(5, "Street address must be at least 5 characters."),

  unit: z.string(),

  landmarks: z
    .array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          address: z.string(),
          latitude: z.number(),
          longitude: z.number(),
          source: z.enum(["google", "custom"]),
          placeId: z.string().optional(),
          is_arrival_point: z.boolean().optional(),
          access_directions: z
            .string()
            .max(
              MAX_LANDMARK_NOTE_LENGTH,
              "Use 1,000 characters or fewer for walking directions.",
            )
            .optional(),
        })
        .refine(
          (landmark) =>
            !landmark.is_arrival_point ||
            Boolean(cleanLandmarkNote(landmark.access_directions)),
          {
            path: ["access_directions"],
            message: "Enter walking directions.",
          },
        ),
    )
    .max(
      MAX_SELECTED_LANDMARKS,
      `You can only add up to ${MAX_SELECTED_LANDMARKS} landmarks.`,
    )
    .refine(
      (landmarks) =>
        landmarks.filter((item) => item.is_arrival_point).length <= 1,
      "Choose only one arrival landmark.",
    ),

  latitude: z
    .number()
    .nullable()
    .refine((value) => value !== null, {
      message: "Business location is required.",
    }),

  longitude: z
    .number()
    .nullable()
    .refine((value) => value !== null, {
      message: "Business location is required.",
    }),

  // Operating Hours
  operatingHours: operatingHoursSchema,

  businessPhotos: z.object({
    storefront: z
      .array(businessPhotoSchema)
      .min(1, "At least one storefront photo is required.")
      .max(3, "You can add up to 3 storefront photos."),

    interior: z.array(businessPhotoSchema),

    products: z.array(businessPhotoSchema),

    additional: z.array(businessPhotoSchema),
  }),

  // Verification Document
  verificationDocuments: verificationDocumentsSchema,
});

export type MerchantRegistrationForm = z.infer<
  typeof merchantRegistrationSchema
>;

export type MerchantRegistrationLandmark =
  MerchantRegistrationForm["landmarks"][number];
