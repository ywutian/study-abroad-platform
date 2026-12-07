import { useMutation } from '@tanstack/react-query';
import { apiClient } from '@/lib/api';
import { essayAiRoutes } from '@study-abroad/shared';
import type {
  GalleryEssayCompareRequest,
  GalleryEssayCompareResponse,
  GalleryEssayQuestionRequest,
  GalleryEssayQuestionResponse,
} from '@study-abroad/shared';
import { AI_TIMEOUTS } from '@/lib/constants';
import type {
  EssayReview,
  PolishResult,
  RewriteResult,
  ContinueResult,
  OpeningResult,
  EssaySuggestEditsResult,
} from '@/types/essay';

export const essayAiKeys = {
  all: ['essay-ai'] as const,
  history: (essayId: string) => [...essayAiKeys.all, 'history', essayId] as const,
};

type EssayReviewRequest = { essayId: string; schoolName?: string; major?: string };

export function useEssayReview(
  onSuccess?: (data: EssayReview, request: EssayReviewRequest) => void
) {
  return useMutation({
    // @cache-invalidation-allowed: AI generation hook — returns generated content to the caller's onSuccess; mutates no cached list/detail
    mutationFn: (data: EssayReviewRequest) =>
      apiClient.post<EssayReview>(essayAiRoutes.review(), data, {
        timeout: AI_TIMEOUTS.AI_REQUEST,
        directApi: true,
      }),
    onSuccess,
  });
}

export function useEssayPolish(onSuccess?: (data: PolishResult) => void) {
  return useMutation({
    // @cache-invalidation-allowed: AI generation hook — returns generated content to the caller's onSuccess; mutates no cached list/detail
    mutationFn: (data: {
      essayId: string;
      content?: string;
      style?: 'formal' | 'vivid' | 'concise';
    }) =>
      apiClient.post<PolishResult>(essayAiRoutes.polish(), data, {
        timeout: AI_TIMEOUTS.AI_REQUEST,
        directApi: true,
      }),
    onSuccess,
  });
}

type EssaySuggestEditsRequest = {
  essayId: string;
  style?: 'formal' | 'vivid' | 'concise';
  focus?: string;
};

export function useEssaySuggestEdits(
  onSuccess?: (
    data: EssaySuggestEditsResult,
    request: EssaySuggestEditsRequest
  ) => void | Promise<void>
) {
  return useMutation({
    // @cache-invalidation-allowed: The workbench refreshes the originating essay's suggestions and revisions.
    mutationFn: (data: EssaySuggestEditsRequest) =>
      apiClient.post<EssaySuggestEditsResult>(essayAiRoutes.suggestEdits(), data, {
        timeout: AI_TIMEOUTS.AI_REQUEST,
        directApi: true,
      }),
    onSuccess,
  });
}

export function useEssayRewrite(onSuccess?: (data: RewriteResult) => void) {
  return useMutation({
    // @cache-invalidation-allowed: AI generation hook — returns generated content to the caller's onSuccess; mutates no cached list/detail
    mutationFn: (data: { paragraph: string; instruction?: string }) =>
      apiClient.post<RewriteResult>(essayAiRoutes.rewriteParagraph(), data, {
        timeout: AI_TIMEOUTS.AI_REQUEST,
        directApi: true,
      }),
    onSuccess,
  });
}

export function useEssayContinue(onSuccess?: (data: ContinueResult) => void) {
  return useMutation({
    // @cache-invalidation-allowed: AI generation hook — returns generated content to the caller's onSuccess; mutates no cached list/detail
    mutationFn: (data: { content: string; prompt?: string; direction?: string }) =>
      apiClient.post<ContinueResult>(essayAiRoutes.continueWriting(), data, {
        timeout: AI_TIMEOUTS.AI_REQUEST,
        directApi: true,
      }),
    onSuccess,
  });
}

export function useEssayOpening(onSuccess?: (data: OpeningResult) => void) {
  return useMutation({
    // @cache-invalidation-allowed: AI generation hook — returns generated content to the caller's onSuccess; mutates no cached list/detail
    mutationFn: (data: { prompt: string; background?: string }) =>
      apiClient.post<OpeningResult>(essayAiRoutes.generateOpening(), data, {
        timeout: AI_TIMEOUTS.AI_REQUEST,
        directApi: true,
      }),
    onSuccess,
  });
}

export function useGalleryEssayQuestion(
  essayId: string,
  onSuccess?: (data: GalleryEssayQuestionResponse) => void
) {
  return useMutation({
    // @cache-invalidation-allowed: gallery essay Q&A persists interaction history; callers refetch affected history when needed
    mutationFn: (data: GalleryEssayQuestionRequest) =>
      apiClient.post<GalleryEssayQuestionResponse>(essayAiRoutes.galleryQuestion(essayId), data, {
        timeout: AI_TIMEOUTS.AI_REQUEST,
        directApi: true,
      }),
    onSuccess,
  });
}

export function useGalleryEssayCompare(
  essayId: string,
  onSuccess?: (data: GalleryEssayCompareResponse) => void
) {
  return useMutation({
    // @cache-invalidation-allowed: compare persists EssayAIResult history; callers decide when to refetch history
    mutationFn: (data: GalleryEssayCompareRequest) =>
      apiClient.post<GalleryEssayCompareResponse>(essayAiRoutes.galleryCompare(essayId), data, {
        timeout: AI_TIMEOUTS.AI_REQUEST,
        directApi: true,
      }),
    onSuccess,
  });
}
