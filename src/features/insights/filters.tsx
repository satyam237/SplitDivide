import { useId, useState } from 'react';
import { Search, SlidersHorizontal } from 'lucide-react';
import { categories, personalCategories, type Group } from '../../contracts/ledger';
import { emptyFilters, isFiltering, type Filters } from './model';
import styles from './insights.module.css';

export function SearchFilters({ groups, people, value, change, count }: {
  groups?: Group[]; people: string[]; value: Filters; change: (next: Filters) => void; count: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const filterCount = [value.person, value.group, value.category, value.from, value.to].filter(Boolean).length;
  const invalid = value.from && value.to && value.from > value.to;
  const options = groups ? [...categories, 'Payment'] : personalCategories;
  const search = groups ? 'Search activity' : 'Search personal records';
  function update(field: keyof Filters, text: string) {
    change({ ...value, [field]: text });
  }
  return <div className={styles.filters} role="search" aria-label={search}>
    <div className={styles.search}>
      <label>
        <Search size={18} aria-hidden="true"/>
        <input type="search" aria-label={search} placeholder={groups ? 'Search activity' : 'Search records'}
          value={value.query} onChange={event => update('query', event.target.value)}/>
      </label>
      <button type="button" className="secondary" aria-expanded={expanded} aria-controls={panelId}
        onClick={() => setExpanded(open => !open)}>
        <SlidersHorizontal size={17} aria-hidden="true"/>Filters{filterCount ? ` (${filterCount})` : ''}
      </button>
    </div>
    <div id={panelId} className={styles.fields} hidden={!expanded}>
      {groups && <label>Group
        <select aria-label="Group" value={value.group} onChange={event => update('group', event.target.value)}>
          <option value="">All groups</option>
          {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
        </select>
      </label>}
      <label>Person
        <select aria-label="Person" value={value.person} onChange={event => update('person', event.target.value)}>
          <option value="">Everyone</option>
          {[...new Set(people)].sort((a, b) => a.localeCompare(b)).map(person =>
            <option key={person} value={person}>{person}</option>)}
        </select>
      </label>
      <label>Category
        <select aria-label="Category" value={value.category} onChange={event => update('category', event.target.value)}>
          <option value="">All categories</option>
          {options.map(category => <option key={category} value={category}>{category}</option>)}
        </select>
      </label>
      <label>From
        <input aria-label="From" type="date" value={value.from} max={value.to || undefined}
          onChange={event => update('from', event.target.value)}/>
      </label>
      <label>To
        <input aria-label="To" type="date" value={value.to} min={value.from || undefined}
          onChange={event => update('to', event.target.value)}/>
      </label>
    </div>
    {isFiltering(value) && <div className={styles.result}>
      <small role="status">{invalid ? 'Choose an end date on or after the start date.' :
        `${count} ${count === 1 ? 'result' : 'results'}`}</small>
      <button type="button" className="text-action" onClick={() => change(emptyFilters)}>Clear filters</button>
    </div>}
  </div>;
}
