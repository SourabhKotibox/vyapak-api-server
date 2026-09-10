import mongoose, { Schema, Document, Types } from 'mongoose';

export interface IUserWishlist extends Document {
  userId: Types.ObjectId;
  contentId: Types.ObjectId;
  contentModelType: 'Content' | 'Movie'; // which collection contentId refers to
  profileId?: string | null; // OTT profile isolation (null = default/unscoped)
  createdAt: Date;
}

const UserWishlistSchema = new Schema<IUserWishlist>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    contentId: { type: Schema.Types.ObjectId, required: true, index: true },
    contentModelType: { type: String, enum: ['Content', 'Movie'], required: true },
    profileId: { type: String, default: null, index: true },
  },
  { timestamps: true }
);

// Keep wishlist entries unique per OTT profile, not just per user.
UserWishlistSchema.index({ userId: 1, contentId: 1, profileId: 1 }, { unique: true });

export const UserWishlistModel = mongoose.model<IUserWishlist>('UserWishlist', UserWishlistSchema);
