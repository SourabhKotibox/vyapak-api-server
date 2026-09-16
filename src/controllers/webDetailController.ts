import type { FastifyReply, FastifyRequest } from 'fastify';
import { ContentModel } from '../models/Content';
import { EpisodeModel } from '../models/Episode';
import { logger } from '../lib/logger';
import { requestContext } from '../lib/context';
import { UserModel } from '../models/User';


export const getWebDetail = async (request: FastifyRequest, reply: FastifyReply) => {
  try {
    const { contentId } = request.params as { contentId: string };
    const query = request.query as { type?: string };
    const typeHint = query.type; // 'show' or 'drama'

    const item = await ContentModel.findById(contentId)
      .populate('genres', 'name')
      .populate('languages', 'name')
      .populate('cast.actor', 'name image designation')
      .populate('crew.director', 'name image designation')
      .populate('crewMembers.crewMember', 'name image designation')
      .lean();

    if (!item) {
      return reply.status(404).send({ success: false, message: 'Content not found' });
    }

    const hours = item.duration ? Math.floor(item.duration / 3600) : 0;
    const minutes = item.duration ? Math.floor((item.duration % 3600) / 60) : 0;
    const durationFormatted = item.duration
      ? hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`
      : null;

    const genreNames = (item.genres || []).map((g: any) => g?.name || g);
    const languageNames = (item.languages || []).map((l: any) => l?.name || l);

    const type = 'show';
    const mappedItem = {
      id: item._id.toString(),
      title: item.title,
      originalTitle: item.originalTitle || null,
      poster: item.posterImage || item.thumbnail || '',
      backdrop: item.bannerImage || item.thumbnail || '',
      type,
      contentType: item.contentType || 'drama',
      playerType: item.contentType === 'series' ? 'standard' : 'shorts',
      year: item.year?.toString() || new Date(item.createdAt).getFullYear().toString(),
      duration: item.duration ? `${item.duration}m` : '120m',
      durationFormatted,
      imdbRating: item.imdbRating?.toString() || (item.rating || '8.0'),
      ageRating: item.ageRating ? `${item.ageRating}+` : 'U/A 13+',
      description: item.description || item.shortDescription || '',
      shortDescription: item.shortDescription || null,
      language: languageNames.length > 0 ? languageNames.join(', ') : 'EN',
      languages: languageNames,
      genres: genreNames,
      genresText: genreNames.join(' & '),
      seasons: item.seasons || 1,
      trailerUrl: item.trailerUrl,
      videoUrl: undefined,
      hlsUrl: undefined,
      videoSettings: null,
      playbackSpeeds: [],
      cast: (item.cast || []).map((c: any) => ({
        id: c.actor?._id?.toString() || null,
        name: c.actor?.name || 'Unknown',
        image: c.actor?.image || c.actor?.avatar || null,
        designation: c.actor?.designation || null,
        role: c.role || 'Actor',
        character: c.character || null,
      })),
      directors: (item.crew || []).filter((c: any) => c.role === 'Director').map((c: any) => c.director?.name || 'Unknown'),
      crew: (item.crew || []).map((c: any) => ({
        id: c.director?._id?.toString() || null,
        name: c.director?.name || 'Unknown',
        image: c.director?.image || null,
        designation: c.director?.designation || null,
        role: c.role || 'Director',
      })),
      crewMembers: (item.crewMembers || []).map((c: any) => ({
        id: c.crewMember?._id?.toString() || null,
        name: c.crewMember?.name || 'Unknown',
        image: c.crewMember?.image || null,
        designation: c.crewMember?.designation || null,
        role: c.role || 'Crew',
      })),
      country: item.country || null,
      studio: item.studio || null,
      producer: item.producer || null,
      tags: item.tags || [],
      isLocked: item.planRequired !== 'free',
      downloadAllowed: item.downloadAllowed !== false,
      planRequired: item.planRequired || 'free',
      episodeMeta: `HD • ${genreNames.join(', ')} • ${durationFormatted || 'N/A'}`,
      isExclusive: item.isExclusive || false,
      featured: item.featured || false,
      trending: item.trending || false,
      releaseDate: item.releaseDate || null,
    };

    const episodes = await EpisodeModel.find({ contentId: item._id })
      .sort({ season: 1, episode: 1 })
      .select('title description thumbnail hlsUrl sourceVideoUrl videoUploadType duration season episode isFree isLocked coinsRequired videoQualities downloadAllowed')
      .lean();

    const userCtx = requestContext.getStore()?.user;
    let isSubscribed = false;

    if (userCtx) {
      const dbUser = await UserModel.findById(userCtx.id).select('subscriptionStatus');
      if (dbUser?.subscriptionStatus === 'active') {
        isSubscribed = true;
      }
    }

    const mappedEpisodes = episodes.map((e: any) => {
      const vType = e.videoUploadType || (e.sourceVideoUrl ? 'url' : (e.hlsUrl ? 'local' : 'url'));
      let epVideoUrl = vType === 'url' ? (e.sourceVideoUrl || e.hlsUrl) : (e.hlsUrl || e.sourceVideoUrl);
      const isLocked = e.isLocked ?? !e.isFree;
      
      let hasAccess = false;
      if (!isLocked || e.isFree) hasAccess = true;
      else if (isSubscribed) hasAccess = true;

      if (!hasAccess) {
        epVideoUrl = null;
      }

      const epQualities: any[] = e.videoQualities || [];
      const epVideoSettings = epVideoUrl
        ? [
            { key: 'auto', label: 'Auto', description: 'Adjusts quality automatically', url: epVideoUrl },
            ...epQualities.map((q: any) => {
              const sizeMB = q.size ? `${Math.round(q.size / (1024 * 1024))} MB` : 'N/A';
              return {
                key: q.quality,
                label: q.quality === '4k' ? '4K' : q.quality.toUpperCase(),
                description: `${q.quality.toUpperCase()} quality option (${sizeMB})`,
                url: q.url,
              };
            })
          ]
        : null;

      return {
        id: e._id.toString(),
        title: e.title,
        description: e.description,
        thumbnail: e.thumbnail,
        videoUploadType: vType,
        sourceVideoUrl: e.sourceVideoUrl || null,
        hlsUrl: e.hlsUrl || null,
        videoUrl: epVideoUrl,
        duration: e.duration ? `${e.duration}m` : '0m',
        season: e.season,
        episode: e.episode,
        isFree: e.isFree,
        isLocked,
        isLockedForUser: !hasAccess,
        downloadAllowed: e.downloadAllowed !== false,
        coinsRequired: e.coinsRequired || 0,
        videoSettings: epVideoSettings,
      };
    });

    let related: any[] = [];
    if (item.genres && item.genres.length > 0) {
      const primaryGenreId = item.genres[0]._id;
      const relatedRaw = await ContentModel.find({ genres: primaryGenreId, _id: { $ne: item._id }, status: 'published' })
        .sort({ views: -1 })
        .limit(5)
        .select('title thumbnail posterImage bannerImage year rating ageRating duration imdbRating isNewContent featured trending views createdAt')
        .lean();
      
      related = relatedRaw.map((r: any) => ({
        id: r._id.toString(),
        title: r.title,
        poster: r.posterImage || r.thumbnail || '',
        type: 'show',
        year: r.year?.toString() || new Date(r.createdAt).getFullYear().toString(),
        duration: r.duration ? `${r.duration}m` : '120m',
        imdbRating: r.imdbRating?.toString() || (r.rating || '8.0'),
        ageRating: r.ageRating ? `${r.ageRating}+` : 'U/A 13+',
      }));
    }

    return reply.send({
      success: true,
      data: {
        ...mappedItem,
        episodes: mappedEpisodes,
        related,
      },
    });

  } catch (error: any) {
    logger.error({ error }, 'Error fetching web detail API data');
    return reply.status(500).send({ success: false, message: 'Internal server error', error: error.message });
  }
};
