export interface BusinessGuideSection {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
}

export interface BusinessGuide {
  id: string;
  title: string;
  subtitle: string;
  audience: string;
  updatedAt: string;
  sections: BusinessGuideSection[];
}

/**
 * Commercial French guides served inside Administration -> Guides d'utilisation.
 * Technical engineering documentation remains separated in /docs for IT operations.
 */
export const BUSINESS_GUIDES: BusinessGuide[] = [
  {
    id: 'user_fr',
    title: 'Guide d’utilisation',
    subtitle: 'Prise en main quotidienne pour les équipes direction, chantier, commercial et comptabilité.',
    audience: 'Tous les collaborateurs',
    updatedAt: 'Décembre 2026',
    sections: [
      {
        heading: 'Connexion et sécurité du compte',
        paragraphs: [
          'Chaque collaborateur dispose d’un compte professionnel personnel créé par l’administrateur de l’entreprise. Les identifiants ne doivent jamais être partagés.',
        ],
        bullets: [
          'Ouvrez REVÊTEMENT depuis votre poste Windows, votre navigateur ou l’application mobile Android.',
          'Saisissez votre adresse e-mail professionnelle et votre mot de passe.',
          'Pour modifier votre mot de passe, ouvrez votre menu profil puis sélectionnez « Mon compte & mot de passe ». Les autres sessions ouvertes sont automatiquement déconnectées.',
          'En cas d’oubli du mot de passe, contactez l’administrateur de votre entreprise afin qu’il effectue une réinitialisation sécurisée.',
        ],
      },
      {
        heading: 'Tableau de bord et suivi quotidien',
        paragraphs: [
          'Le tableau de bord regroupe en temps réel les indicateurs essentiels adaptés à votre rôle : chantiers actifs, avancement moyen, factures en attente d’encaissement, alertes de stock et tâches prioritaires.',
        ],
        bullets: [
          'Utilisez la recherche globale en haut de l’écran pour retrouver rapidement un chantier, un client, une facture, une tâche ou un document.',
          'Consultez la cloche de notifications pour traiter immédiatement les échéances, approbations et alertes de rupture.',
        ],
      },
      {
        heading: 'Chantiers, planning et équipes',
        bullets: [
          'Dans « Projets & Chantiers », créez des dossiers combinant plusieurs activités dans l’ordre réel d’intervention (préparation, sablage, peinture, protection, etc.).',
          'Suivez chaque phase, enregistrez les journaux d’avancement terrain et validez les contrôles qualité.',
          'Dans « Planning & Tâches », organisez les échéances de chaque collaborateur et suivez les blocages éventuels.',
        ],
      },
      {
        heading: 'Commercial, facturation et stocks',
        bullets: [
          'Gérez vos fiches clients et fournisseurs dans « Clients & Partenaires ».',
          'Établissez vos contrats, devis et factures avec calcul automatique des montants HT, TVA et TTC.',
          'Enregistrez les règlements partiels ou totaux afin de maintenir des soldes clients toujours exacts.',
          'Suivez les entrées, sorties et réceptions de bons de commande dans « Stocks & Achats ».',
        ],
      },
      {
        heading: 'Documents et application mobile Android',
        bullets: [
          'Centralisez plans, devis signés, fiches techniques, bons de réception et photos de chantier dans « Documents ».',
          'Sur Android, consultez vos chantiers et tâches en déplacement, ajoutez des notes terrain et synchronisez-les automatiquement dès le retour du réseau.',
        ],
      },
    ],
  },
  {
    id: 'admin_fr',
    title: 'Guide d’administration',
    subtitle: 'Gestion de l’entreprise, des accès, des approbations et du contrôle interne.',
    audience: 'Direction et administrateurs',
    updatedAt: 'Décembre 2026',
    sections: [
      {
        heading: 'Informations de l’entreprise',
        paragraphs: [
          'Depuis « Administration → Entreprise », maintenez à jour la raison sociale, la forme juridique, l’identifiant fiscal, les coordonnées officielles et le taux de TVA par défaut.',
          'Ces informations apparaissent automatiquement sur les documents commerciaux, factures et exports de gestion.',
        ],
      },
      {
        heading: 'Activités et circuits d’approbation',
        bullets: [
          'Créez, désactivez ou supprimez les activités de l’entreprise sans perdre l’historique des chantiers déjà réalisés.',
          'Traitez les demandes en attente dans « Approbations » : chaque validation ou rejet motivé est horodaté et enregistré dans le journal d’audit.',
        ],
      },
      {
        heading: 'Comptes collaborateurs, rôles et appareils',
        bullets: [
          'Créez les comptes depuis « Utilisateurs & rôles » en attribuant le rôle strictement nécessaire : Administrateur, Responsable, Chef de chantier, Comptable ou Collaborateur.',
          'En cas de départ d’un salarié, suspendez immédiatement son compte afin de préserver l’historique tout en bloquant son accès.',
          'En cas de perte ou de vol d’un téléphone ou d’un ordinateur, révoquez sa session dans « Appareils & sessions ».',
          'Lorsque la réinitialisation d’un mot de passe est effectuée, toutes les sessions actives de l’utilisateur sont fermées automatiquement.',
        ],
      },
      {
        heading: 'Traçabilité et journal d’audit',
        paragraphs: [
          'Le « Journal d’audit » conserve un historique infalsifiable des opérations sensibles : connexions, créations de comptes, décisions d’approbation, opérations financières, mouvements de stock et sauvegardes.',
          'Utilisez la recherche et les filtres pour retrouver rapidement une action par collaborateur ou par date.',
        ],
      },
    ],
  },
  {
    id: 'backup_fr',
    title: 'Sauvegardes et continuité',
    subtitle: 'Protéger durablement les données commerciales, financières et documentaires de la société.',
    audience: 'Direction et administrateurs',
    updatedAt: 'Décembre 2026',
    sections: [
      {
        heading: 'Contenu protégé',
        paragraphs: [
          'Chaque sauvegarde complète capture simultanément l’ensemble des données de gestion (clients, chantiers, factures, paiements, stocks, utilisateurs, historique) ainsi que tous les documents et pièces jointes enregistrés.',
        ],
      },
      {
        heading: 'Sauvegardes automatiques et manuelles',
        bullets: [
          'Activez les sauvegardes automatiques depuis « Administration → Entreprise » et choisissez la fréquence recommandée (24 heures conseillé).',
          'Avant une clôture comptable, un inventaire ou une opération importante, créez une sauvegarde manuelle dans « Administration → Sauvegardes ».',
          'Utilisez le bouton « Vérifier » pour contrôler l’intégrité complète d’une sauvegarde et de ses documents joints.',
        ],
      },
      {
        heading: 'Restauration sécurisée',
        bullets: [
          'Avant toute restauration, le système contrôle l’intégrité du point de sauvegarde sélectionné et refuse toute archive incomplète.',
          'Un instantané de sécurité de l’état actuel est automatiquement créé avant le remplacement des données.',
          'Par mesure de sécurité, la dernière sauvegarde valide ne peut jamais être supprimée.',
        ],
      },
      {
        heading: 'Bonne pratique de conservation externe',
        paragraphs: [
          'Pour une protection maximale contre les pannes matérielles, les sinistres ou les vols, téléchargez régulièrement une copie de vos sauvegardes récentes vers un support externe chiffré conservé en dehors des locaux de l’entreprise.',
        ],
      },
    ],
  },
];
