import React, { useEffect, useState } from 'react';
import { Clock, ArrowRight, Loader2 } from 'lucide-react';
import { api } from '../../services/api';

export const BlogInsights: React.FC = () => {
  const [posts, setPosts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activePost, setActivePost] = useState<any | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getBlogs()
      .then((res) => {
        if (active && res?.success && Array.isArray(res.posts)) {
          setPosts(res.posts);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-12">
      <div className="text-center max-w-2xl mx-auto space-y-2">
        <span className="text-xs font-bold text-[#F47716] uppercase tracking-wider">Knowledge Base</span>
        <h1 className="text-3xl font-extrabold text-[#10264B]">Blog & Insights</h1>
        <p className="text-xs sm:text-sm text-gray-500">
          Latest updates, industry trends, exam tips and career guidance from the AIICQB board.
        </p>
      </div>

      {loading ? (
        <div className="py-12 text-center">
          <Loader2 className="w-7 h-7 animate-spin text-[#F47716] mx-auto" />
        </div>
      ) : posts.length === 0 ? (
        <div className="bg-white rounded-2xl border border-gray-200 p-8 text-center text-xs text-gray-500">
          No published articles found in the database.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          {posts.map((post) => (
            <article
              key={post.id || post.title}
              className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between"
            >
              <div className="p-6 space-y-4">
                <div className="flex items-center justify-between text-xs text-gray-400">
                  <span className="px-2.5 py-0.5 bg-orange-50 text-[#F47716] font-semibold rounded">
                    {post.category}
                  </span>
                  <span className="flex items-center space-x-1">
                    <Clock className="w-3.5 h-3.5" />
                    <span>{post.readTime}</span>
                  </span>
                </div>

                <h2
                  onClick={() => setActivePost(post)}
                  className="text-base font-bold text-[#10264B] leading-snug hover:text-[#F47716] transition-colors cursor-pointer"
                >
                  {post.title}
                </h2>

                <p className="text-xs text-gray-500 leading-relaxed">{post.excerpt || post.summary}</p>
              </div>

              <div className="px-6 py-4 bg-slate-50 border-t border-gray-100 flex items-center justify-between text-xs">
                <span className="text-gray-400">{post.date}</span>
                <button
                  onClick={() => setActivePost(post)}
                  className="font-bold text-[#10264B] hover:text-[#F47716] flex items-center space-x-1 cursor-pointer"
                >
                  <span>Read Full Article</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {activePost && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4" onClick={() => setActivePost(null)}>
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <span className="px-2.5 py-0.5 bg-orange-50 text-[#F47716] text-xs font-semibold rounded">{activePost.category}</span>
            <h3 className="text-lg font-extrabold text-[#10264B]">{activePost.title}</h3>
            <p className="text-xs text-gray-600 leading-relaxed">{activePost.content || activePost.excerpt || activePost.summary}</p>
            <div className="flex justify-between items-center pt-2 text-xs text-gray-400">
              <span>{activePost.date} • {activePost.readTime}</span>
              <button
                onClick={() => setActivePost(null)}
                className="px-4 py-1.5 bg-[#10264B] text-white rounded-lg font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
