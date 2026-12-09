import type { APIRoute } from 'astro';
import { journaliser } from '../../../lib/espace';
import { documentAccessible, pageDocumentIntrouvable, pageSansStockage, servir, servirPdf, urlLogoCabinet } from '../../../lib/fichiers';
import { envDe } from '../../../lib/mail';
import { PREFIXE_BASE, conseillerDe, pdfEnBase } from '../../../lib/rapport';

export const prerender = false;

/**
 * Télécharge un rapport. Session, locataire et rôle sont contrôlés avant toute lecture :
 * un viewer ne reçoit que ses propres documents, le personnel du cabinet ceux de son locataire.
 * Sans session (ou session d'un autre cabinet, que le middleware ne retient pas sur cet hôte) : « Introuvable. ».
 * Document inconnu, étranger ou d'un autre viewer : la même réponse, 404, avec le chemin du retour (et, pour le client, qui joindre).
 * Un rapport fabriqué par le cabinet est tenu en base ; un PDF déposé, dans le bucket.
 */
export const GET: APIRoute = async (ctx) => {
  const { utilisateur, tenant } = ctx.locals;
  if (!utilisateur || !tenant || utilisateur.tenant_id !== tenant.id) return new Response('Introuvable.', { status: 404 });
  const env = envDe(ctx.locals);
  const client = utilisateur.role === 'viewer';
  const retour = client ? '/espace/rapports' : '/gestionnaire/clients';
  const contact = async () => (client ? { cabinet: tenant.nom, ...(await conseillerDe(env.DB, tenant.id)) } : null);
  const charte = async () => ({ cabinet: tenant.nom, theme: tenant.theme ?? '', logo: await urlLogoCabinet(env.DB, tenant.id) });
  const absent = async () => pageDocumentIntrouvable(retour, await contact(), await charte());
  const doc = await documentAccessible(env.DB, tenant.id, utilisateur, ctx.params.id ?? '');
  if (!doc?.cle_fichier) return absent();

  let reponse: Response;
  if (doc.cle_fichier.startsWith(PREFIXE_BASE)) {
    const pdf = await pdfEnBase(env.DB, doc.id);
    if (!pdf) return absent();
    reponse = servirPdf(pdf, doc.titre);
  } else {
    if (!env.FICHIERS) return pageSansStockage(retour, await contact(), await charte());
    reponse = await servir(env.FICHIERS, tenant.id, doc.cle_fichier, { cache: 'private, no-store', telechargement: { nom: doc.titre } });
    if (reponse.status === 404) return absent();
  }
  // La consultation d'un viewer est la preuve qu'il a eu le document : journal du lot 01.
  if (reponse.ok && utilisateur.role === 'viewer') await journaliser(env.DB, utilisateur.id, `/fichiers/document/${doc.id}`);
  return reponse;
};
