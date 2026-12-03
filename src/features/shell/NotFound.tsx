import { Compass } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';

import { EmptyState } from '../../ui/misc';

/** An address that matches no page: say so, rather than silently sending people elsewhere. */
export default function NotFound() {
  const { slug } = useParams();
  useEffect(() => {
    const before = document.title;
    document.title = 'Page not found · Orbit';
    return () => void (document.title = before);
  }, []);
  return (
    <div className="flex h-full flex-1 items-center justify-center bg-canvas">
      <EmptyState
        icon={<Compass size={20} />}
        title="Page not found"
        action={
          <Link to={slug ? `/w/${slug}/home` : '/'} className="inline-flex h-8 items-center rounded-lg bg-accent px-3 text-[13px] font-medium text-white hover:bg-accent-hover">
            {slug ? 'Go to Home' : 'Go to Orbit'}
          </Link>
        }
      >
        This link may be mistyped, or the page has moved.
      </EmptyState>
    </div>
  );
}
